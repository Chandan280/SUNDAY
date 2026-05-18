const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const rexAgent = require('../agents/rex');
const ivyAgent = require('../agents/ivy');
const miloAgent = require('../agents/milo');

function makeLiveAssets() {
    const rootDir = path.join(process.cwd(), 'Automation Live Assets', `sunday-live-assets-${Date.now()}`);
    const folderPath = path.join(rootDir, 'Sunday Live Folder');
    const notesPath = path.join(rootDir, 'sunday-live-notes.txt');
    const pdfPath = path.join(rootDir, 'sunday-live-doc.pdf');

    fs.mkdirSync(folderPath, { recursive: true });
    fs.writeFileSync(notesPath, 'Sunday live notes');
    fs.writeFileSync(
        pdfPath,
        `%PDF-1.1
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] >>
endobj
xref
0 4
0000000000 65535 f 
0000000010 00000 n 
0000000063 00000 n 
0000000122 00000 n 
trailer
<< /Size 4 /Root 1 0 R >>
startxref
178
%%EOF`
    );

    return {
        rootDir,
        folderPath,
        notesPath,
        pdfPath
    };
}

async function expectSuccess(label, promise) {
    const result = await promise;
    console.log(`${label}:`, result.success, result.response || result.message || result.error || '');
    assert.strictEqual(result.success, true, `${label} should succeed`);
    return result;
}

async function run() {
    const assets = makeLiveAssets();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

    console.log('Running live automation hardening test...');
    console.log('Assets:', assets);

    await expectSuccess('Open Pages', rexAgent.process('open Pages'));
    await expectSuccess('Close Pages', rexAgent.process('close Pages'));

    await expectSuccess('Open website', rexAgent.process('open wikipedia.org'));
    await expectSuccess('Search known domain', rexAgent.process('search wikipedia.org for dehradun'));
    await expectSuccess('Search arbitrary domain', rexAgent.process('search openai.com for pricing'));
    await expectSuccess('Close website', rexAgent.process('close wikipedia.org'));

    await expectSuccess('Open folder', rexAgent.process(`open ${assets.folderPath}`));
    await expectSuccess('Close current folder', rexAgent.process('close this folder'));

    await expectSuccess('Open PDF', rexAgent.process(`open ${assets.pdfPath}`));
    await expectSuccess('Close current PDF', rexAgent.process('close this pdf'));

    await expectSuccess('Set alarm', ivyAgent.process(`set an alarm for tomorrow at 7 pm`));
    await expectSuccess('Create calendar event', ivyAgent.process(`create calendar event Sunday live event ${timestamp} tomorrow at 7 pm`));
    await expectSuccess(
        'Draft email',
        ivyAgent.process('write a mail to chandangosai76@gmail.com saying Sunday live automation draft')
    );
    await expectSuccess('Cancel email', ivyAgent.process('no dont'));

    const compoundResult = await expectSuccess(
        'Compound automation',
        miloAgent.process(
            `remind me to Sunday compound reminder ${timestamp} tomorrow at 8 pm and write a mail to chandangosai76@gmail.com saying Sunday compound draft ${timestamp} and search wikipedia.org for dehradun`
        )
    );
    assert.ok(compoundResult.pendingEmailConfirmation, 'Compound automation should leave the email waiting for confirmation');
    await expectSuccess('Cancel compound email', ivyAgent.process('no dont'));

    console.log('Live automation hardening passed.');
}

run().catch((error) => {
    console.error('Live automation hardening failed:', error);
    process.exit(1);
});
