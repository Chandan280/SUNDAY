const { exec, execFile } = require('child_process');
const actionLogger = require('../logs/actionLogger');

class ScreenTool {
    constructor() {
        this.name = 'screenTool';
    }

    runAppleScript(script) {
        return new Promise((resolve) => {
            execFile('osascript', ['-e', script], (error, stdout, stderr) => {
                if (error) {
                    resolve({
                        success: false,
                        error: error.message,
                        stderr
                    });
                    return;
                }

                resolve({
                    success: true,
                    stdout: String(stdout || '').trim(),
                    stderr
                });
            });
        });
    }

    permissionGuidance(error = '') {
        const message = String(error || '');
        if (/not authorized|not allowed|privacy|permission|1002|1743/i.test(message)) {
            return 'macOS blocked screen/accessibility access. Enable Screen Recording and Accessibility for Terminal/Codex, then retry.';
        }
        return 'If this keeps failing, check macOS Screen Recording and Accessibility permissions for Terminal/Codex.';
    }

    async captureScreen() {
        actionLogger.logAction('screen_capture', {}, 'pending');

        return new Promise((resolve, reject) => {
            exec('screencapture -x /tmp/screen_capture.png', (error, stdout, stderr) => {
                if (error) {
                    actionLogger.logError(error, {});
                    resolve({
                        success: false,
                        error: error.message,
                        stderr,
                        recovery: this.permissionGuidance(`${error.message} ${stderr}`)
                    });
                } else {
                    actionLogger.logAction('screen_capture', {}, 'success');
                    resolve({
                        success: true,
                        path: '/tmp/screen_capture.png'
                    });
                }
            });
        });
    }

    async captureScreenWithRegion(region) {
        actionLogger.logAction('screen_capture_region', { region }, 'pending');

        const { x, y, width, height } = region;
        
        return new Promise((resolve, reject) => {
            exec(`screencapture -x -R ${x},${y},${width},${height} /tmp/screen_capture_region.png`, (error, stdout, stderr) => {
                if (error) {
                    actionLogger.logError(error, { region });
                    resolve({
                        success: false,
                        error: error.message
                    });
                } else {
                    actionLogger.logAction('screen_capture_region', { region }, 'success');
                    resolve({
                        success: true,
                        path: '/tmp/screen_capture_region.png'
                    });
                }
            });
        });
    }

    async getScreenInfo() {
        actionLogger.logAction('screen_info', {}, 'pending');

        return new Promise((resolve, reject) => {
            exec('system_profiler SPDisplaysDataType', (error, stdout, stderr) => {
                if (error) {
                    actionLogger.logError(error, {});
                    resolve({
                        success: false,
                        error: error.message
                    });
                } else {
                    actionLogger.logAction('screen_info', {}, 'success');
                    
                    // Parse display info
                    const resolutionMatch = stdout.match(/Resolution: (\d+) x (\d+)/);
                    const resolution = resolutionMatch ? `${resolutionMatch[1]}x${resolutionMatch[2]}` : 'Unknown';
                    
                    resolve({
                        success: true,
                        resolution,
                        info: stdout
                    });
                }
            });
        });
    }

    async getTextFromScreen() {
        actionLogger.logAction('screen_ocr', {}, 'pending');

        const capture = await this.captureScreen();
        const accessibility = await this.getAccessibilityText();
        if (accessibility.success && accessibility.text) {
            actionLogger.logAction('screen_ocr', { method: 'accessibility', textLength: accessibility.text.length }, 'success');
            return {
                success: true,
                method: 'accessibility',
                capturePath: capture.path || null,
                text: accessibility.text,
                windowTitle: accessibility.windowTitle,
                app: accessibility.app,
                warnings: capture.success ? [] : [capture.recovery || capture.error].filter(Boolean)
            };
        }

        if (capture.success) {
            actionLogger.logAction('screen_ocr', { method: 'capture_only' }, 'warning');
            return {
                success: true,
                method: 'capture_only',
                capturePath: capture.path,
                text: '',
                warning: 'Screen capture worked, but readable text was not available through Accessibility.',
                recovery: 'Enable Accessibility for Terminal/Codex, or keep the target text selectable/visible in the active app.'
            };
        }

        actionLogger.logAction('screen_ocr', {}, 'failed');
        return {
            success: false,
            method: null,
            text: '',
            error: accessibility.error || capture.error || 'Screen read failed.',
            recovery: accessibility.recovery || capture.recovery || this.permissionGuidance()
        };
    }

    async getAccessibilityText() {
        const appleScript = `
tell application "System Events"
    set frontProc to first application process whose frontmost is true
    set appName to name of frontProc
    set windowTitle to ""
    set readableText to ""
    try
        set frontWindow to front window of frontProc
        set windowTitle to title of frontWindow
        try
            set readableText to readableText & " " & (value of static texts of frontWindow as text)
        end try
        try
            set readableText to readableText & " " & (name of UI elements of frontWindow as text)
        end try
        try
            set readableText to readableText & " " & (value of text fields of frontWindow as text)
        end try
    on error errMsg
        return "ERROR|" & appName & "|" & errMsg
    end try
    return "OK|" & appName & "|" & windowTitle & "|" & readableText
end tell
`;
        const result = await this.runAppleScript(appleScript);
        if (!result.success) {
            return {
                success: false,
                error: result.error,
                recovery: this.permissionGuidance(`${result.error} ${result.stderr}`)
            };
        }

        const [status, app, windowTitle, ...textParts] = result.stdout.split('|');
        if (status !== 'OK') {
            return {
                success: false,
                app,
                error: textParts.join('|') || windowTitle || 'Accessibility text read failed.',
                recovery: this.permissionGuidance(textParts.join('|') || windowTitle)
            };
        }

        return {
            success: true,
            app,
            windowTitle,
            text: textParts.join('|').replace(/\s+/g, ' ').trim()
        };
    }

    async getActiveWindowInfo() {
        actionLogger.logAction('window_info', {}, 'pending');

        const appleScript = `
            tell application "System Events"
                set frontApp to name of first application process whose frontmost is true
                try
                    set frontWindow to front window of application process frontApp
                    if frontWindow exists then
                        try
                            set windowTitle to title of frontWindow
                            set windowBounds to bounds of frontWindow
                            return "APP:" & frontApp & "|TITLE:" & windowTitle & "|BOUNDS:" & (item 1 of windowBounds) & "," & (item 2 of windowBounds) & "," & (item 3 of windowBounds) & "," & (item 4 of windowBounds)
                        on error errMsg
                            return "APP:" & frontApp & "|ERROR:" & errMsg
                        end try
                    else
                        return "APP:" & frontApp & "|ERROR:No front window"
                    end if
                on error errMsg
                    return "APP:" & frontApp & "|ERROR:" & errMsg
                end try
            end tell
        `;

        return new Promise((resolve) => {
            this.runAppleScript(appleScript).then((scriptResult) => {
                if (!scriptResult.success) {
                    actionLogger.logError(new Error(scriptResult.error), {});
                    resolve({
                        success: false,
                        error: scriptResult.error,
                        recovery: this.permissionGuidance(`${scriptResult.error} ${scriptResult.stderr}`)
                    });
                    return;
                }

                actionLogger.logAction('window_info', {}, 'success');
                const output = scriptResult.stdout.trim();
                    const parts = output.split('|');
                    const app = parts[0]?.replace('APP:', '') || 'Unknown';
                    const errorPart = parts.find((part) => part.startsWith('ERROR:'));
                    const titlePart = parts.find((part) => part.startsWith('TITLE:'));
                    const boundsPart = parts.find((part) => part.startsWith('BOUNDS:'));

                    const info = {
                        app,
                        title: titlePart ? titlePart.replace('TITLE:', '') : '',
                        bounds: boundsPart ? boundsPart.replace('BOUNDS:', '') : 'N/A',
                        error: errorPart ? errorPart.replace('ERROR:', '') : null
                    };
                    
                    // Mark as success if we got app info, even if bounds failed
                    resolve({
                        success: true,
                        info
                    });
            });
        });
    }

    parseBounds(bounds = '') {
        const parts = String(bounds || '').split(',').map((value) => Number(value.trim()));
        if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
            return null;
        }

        const [left, top, right, bottom] = parts;
        return {
            left,
            top,
            right,
            bottom,
            width: Math.max(0, right - left),
            height: Math.max(0, bottom - top)
        };
    }

    summarizeScreenText(text = '') {
        const cleaned = String(text || '')
            .replace(/missing\s*value/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (!cleaned) {
            return 'No readable screen text was detected.';
        }

        return cleaned.length <= 260 ? cleaned : `${cleaned.slice(0, 257)}...`;
    }

    redactSensitiveText(text = '') {
        return String(text || '')
            .replace(/\b(?:\d[ -]?){13,19}\b/g, '[redacted card number]')
            .replace(/\b(?:otp|one[-\s]?time password|verification code|2fa code)\s*[:#-]?\s*[A-Z0-9 -]{4,10}\b/gi, '[redacted verification code]')
            .replace(/\b(password|passcode|pin)\s*[:#-]\s*\S+/gi, '$1: [redacted]')
            .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted email]')
            .replace(/\b(?:\+?\d[\d\s().-]{7,}\d)\b/g, '[redacted phone]');
    }

    async readScreenContext() {
        const [windowInfo, ocr, windows] = await Promise.all([
            this.getActiveWindowInfo(),
            this.getTextFromScreen(),
            this.listAllWindows().catch((error) => ({ success: false, error: error.message }))
        ]);

        const activeWindow = windowInfo.info || null;
        if (activeWindow && activeWindow.bounds && typeof activeWindow.bounds === 'string') {
            activeWindow.boundsRect = this.parseBounds(activeWindow.bounds);
        }

        const rawText = String(ocr.text || '').replace(/missing\s*value/gi, ' ').replace(/\s+/g, ' ').trim();
        const text = this.redactSensitiveText(rawText);
        const visibleText = this.summarizeScreenText(text);
        const appLabel = activeWindow?.app || 'Unknown app';
        const titleLabel = activeWindow?.title ? `, window: ${activeWindow.title}` : '';
        const warnings = [
            ...(ocr.warnings || []),
            activeWindow?.error ? `Window bounds unavailable: ${activeWindow.error}` : null
        ].filter(Boolean);

        return {
            success: Boolean(windowInfo.success || ocr.success),
            activeWindow,
            visibleText,
            text,
            rawTextAvailable: Boolean(rawText),
            redacted: rawText !== text,
            method: ocr.method || null,
            capturePath: ocr.capturePath || null,
            permissionGuidance: ocr.recovery || windowInfo.recovery || null,
            windows: windows.success ? windows.windows.slice(0, 12) : [],
            errors: [windowInfo.error, ocr.error, windows.error].filter(Boolean),
            warnings,
            summary: `Active app: ${appLabel}${titleLabel}. ${visibleText}`
        };
    }

    async listAllWindows() {
        actionLogger.logAction('window_list', {}, 'pending');

        const appleScript = `
            tell application "System Events"
                set windowList to {}
                set windowCount to 0
                repeat with proc in application processes
                    try
                        set appName to name of proc
                        repeat with win in windows of proc
                            set windowCount to windowCount + 1
                            set end of windowList to "APP:" & appName & "|TITLE:" & title of win
                        end repeat
                    end try
                end repeat
                return "COUNT:" & windowCount & "|WINDOWS:" & (windowList as string)
            end tell
        `;

        return new Promise((resolve) => {
            this.runAppleScript(appleScript).then((scriptResult) => {
                if (!scriptResult.success) {
                    actionLogger.logError(new Error(scriptResult.error), {});
                    resolve({
                        success: false,
                        error: scriptResult.error
                    });
                    return;
                }

                actionLogger.logAction('window_list', {}, 'success');
                const output = scriptResult.stdout.trim();
                const parts = output.split('|');

                const count = parseInt(parts[0]?.replace('COUNT:', '') || '0');
                const windowsStr = parts[1]?.replace('WINDOWS:', '') || '';

                const windows = [];
                if (windowsStr) {
                    const windowItems = windowsStr.split(',');
                    for (const item of windowItems) {
                        const app = item?.match(/APP:([^|]+)/)?.[1] || '';
                        const title = item?.match(/TITLE:([^|]+)/)?.[1] || '';
                        if (app || title) {
                            windows.push({ app, title });
                        }
                    }
                }

                resolve({
                    success: true,
                    count,
                    windows
                });
            });
        });
    }

    async clickAtPosition(x, y) {
        actionLogger.logAction('screen_click', { x, y }, 'pending');

        const appleScript = `
            tell application "System Events"
                click at {${x}, ${y}}
            end tell
        `;

        return new Promise((resolve) => {
            this.runAppleScript(appleScript).then((scriptResult) => {
                if (!scriptResult.success) {
                    actionLogger.logError(new Error(scriptResult.error), { x, y });
                    resolve({
                        success: false,
                        error: scriptResult.error
                    });
                    return;
                }

                actionLogger.logAction('screen_click', { x, y }, 'success');
                resolve({
                    success: true
                });
            });
        });
    }
}

const screenTool = new ScreenTool();

module.exports = screenTool;
