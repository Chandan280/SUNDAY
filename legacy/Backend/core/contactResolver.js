const macTool = require('../tools/macTool');
const settingsManager = require('./settingsManager');

function normalizeText(value = '') {
    return String(value || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
}

function isEmail(value = '') {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(String(value || '').trim());
}

function normalizePhone(value = '') {
    const digits = String(value || '').replace(/[^\d+]/g, '');
    return digits || null;
}

class ContactResolver {
    async lookupContacts(query = '') {
        const normalizedQuery = normalizeText(query);
        if (!normalizedQuery) {
            return [];
        }

        const safeQuery = query.replace(/"/g, '\\"');
        const script = `
set AppleScript's text item delimiters to linefeed
tell application "Contacts"
    set matchedPeople to every person whose name contains "${safeQuery}"
    set outputLines to {}
    repeat with personRecord in matchedPeople
        set personName to name of personRecord
        set end of outputLines to personName
    end repeat
    if (count of outputLines) is 0 then
        return ""
    end if
    return outputLines as text
end tell
`;

        let result;
        try {
            result = await macTool.executeAppleScript(script);
        } catch (error) {
            return [];
        }

        if (!result.success || !String(result.stdout || '').trim()) {
            return [];
        }

        return String(result.stdout || '')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
                const [displayName = ''] = line.split('\t');
                return {
                    displayName: displayName.trim(),
                    normalizedName: normalizeText(displayName),
                    email: null,
                    phone: null,
                    imessageTarget: null,
                    whatsappName: displayName.trim(),
                    source: 'mac_contacts'
                };
            });
    }

    buildAliasCandidate(alias = '', trusted = {}) {
        if (!trusted) {
            return null;
        }

        return {
            displayName: trusted.displayName || alias,
            normalizedName: normalizeText(trusted.displayName || alias),
            email: trusted.email || null,
            phone: normalizePhone(trusted.phone),
            imessageTarget: trusted.imessageTarget || trusted.email || normalizePhone(trusted.phone) || null,
            whatsappName: trusted.whatsappName || trusted.displayName || alias,
            preferredChannel: trusted.preferredChannel || null,
            source: 'settings_alias'
        };
    }

    dedupeCandidates(candidates = []) {
        const seen = new Set();
        return candidates.filter((candidate) => {
            const key = JSON.stringify({
                displayName: candidate.displayName,
                email: candidate.email,
                phone: candidate.phone,
                imessageTarget: candidate.imessageTarget,
                whatsappName: candidate.whatsappName
            });
            if (seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });
    }

    async resolveContact(query = '', options = {}) {
        const channel = String(options.channel || '').trim().toLowerCase();
        const normalizedQuery = normalizeText(query);
        if (!normalizedQuery) {
            return {
                success: false,
                error: 'No contact was provided.',
                error_code: 'CONTACT_MISSING'
            };
        }

        const trusted = settingsManager.getTrustedContact(normalizedQuery);
        const aliasCandidate = this.buildAliasCandidate(query, trusted);
        let candidates = aliasCandidate ? [aliasCandidate] : [];

        if (isEmail(query)) {
            candidates.push({
                displayName: query,
                normalizedName: normalizedQuery,
                email: query.trim(),
                phone: null,
                imessageTarget: query.trim(),
                whatsappName: query.trim(),
                source: 'direct_email'
            });

            if (channel === 'imessage') {
                return {
                    success: true,
                    exact: true,
                    resolution: 'direct_email',
                    contact: candidates[candidates.length - 1],
                    candidates: [query.trim()]
                };
            }
        }

        const normalizedPhone = normalizePhone(query);
        if (normalizedPhone) {
            candidates.push({
                displayName: query,
                normalizedName: normalizedQuery,
                email: null,
                phone: normalizedPhone,
                imessageTarget: normalizedPhone,
                whatsappName: query.trim(),
                source: 'direct_phone'
            });

            if (channel === 'imessage') {
                return {
                    success: true,
                    exact: true,
                    resolution: 'direct_phone',
                    contact: candidates[candidates.length - 1],
                    candidates: [query.trim()]
                };
            }
        }

        if (channel === 'whatsapp' && candidates.length === 0) {
            return {
                success: true,
                exact: true,
                resolution: 'query_only',
                contact: {
                    displayName: query.trim(),
                    normalizedName: normalizedQuery,
                    whatsappName: query.trim(),
                    source: 'direct_query'
                },
                candidates: []
            };
        }

        let contactMatches = [];
        try {
            contactMatches = await this.lookupContacts(query);
        } catch (error) {
            contactMatches = [];
        }
        candidates = this.dedupeCandidates([...candidates, ...contactMatches]);

        const exactMatches = candidates.filter((candidate) => candidate.normalizedName === normalizedQuery);
        const resolvedCandidates = exactMatches.length > 0 ? exactMatches : candidates;

        if (resolvedCandidates.length === 0) {
            return {
                success: false,
                error: `No contact matched ${query}.`,
                error_code: 'CONTACT_NOT_FOUND'
            };
        }

        if (resolvedCandidates.length > 1) {
            return {
                success: false,
                error: `I found multiple contacts for ${query}.`,
                error_code: 'CONTACT_AMBIGUOUS',
                candidates: resolvedCandidates.map((candidate) => candidate.displayName)
            };
        }

        const contact = resolvedCandidates[0];
        if (channel === 'imessage' && !contact.imessageTarget) {
            return {
                success: false,
                error: `I couldn't find an iMessage route for ${contact.displayName || query}.`,
                error_code: 'IMESSAGE_ROUTE_UNAVAILABLE',
                candidates: [contact.displayName || query]
            };
        }

        return {
            success: true,
            exact: true,
            resolution: contact.source,
            contact,
            candidates: [contact.displayName || query]
        };
    }
}

module.exports = new ContactResolver();
module.exports.normalizeText = normalizeText;
module.exports.normalizePhone = normalizePhone;
module.exports.isEmail = isEmail;
