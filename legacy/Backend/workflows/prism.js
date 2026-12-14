const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const fileTool = require('../tools/fileTool');

class PrismWorkflow {
    constructor() {
        this.name = 'Prism';
    }

    isPresentationRequest(input = '') {
        const normalized = String(input || '').trim().toLowerCase();
        if (!normalized) {
            return false;
        }

        return /\b(create|make|build|generate)\b/.test(normalized)
            && /\b(presentation|slide|slides|deck|pitch deck|pitch)\b/.test(normalized);
    }

    emitProgress(runtime = {}, content = '', details = {}) {
        if (typeof runtime.emitEvent === 'function') {
            runtime.emitEvent('task_progress', content, {
                agent: 'prism',
                workflow: 'prism',
                ...details
            });
        }
    }

    getWorkspaceRoot() {
        return process.env.SUNDAY_WORKSPACE_DIR || path.join(os.homedir(), 'Desktop', 'Sunday Workspace');
    }

    slugify(value = '') {
        return String(value)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 48);
    }

    toTitleCase(value = '') {
        return String(value)
            .split(/[\s_-]+/)
            .filter(Boolean)
            .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }

    parseRequirements(input = '') {
        const normalized = String(input || '').trim();
        const lower = normalized.toLowerCase();
        const slideCountMatch = lower.match(/\b(\d{1,2})\s+(?:slides?|pages?)\b/);
        const audienceMatch = normalized.match(/\b(?:for|to)\s+(.+?)(?:\s+with\s+\d+\s+slides?)?$/i);
        const topic = normalized
            .replace(/^(create|make|build|generate)\s+/i, '')
            .replace(/\b(a|an)\b/gi, ' ')
            .replace(/\b(presentation|slide deck|deck|slides|pitch deck|pitch)\b/gi, ' ')
            .replace(/\bfor\s+.+$/i, ' ')
            .replace(/\bwith\s+\d+\s+slides?\b/i, ' ')
            .replace(/\s+/g, ' ')
            .trim() || 'Sunday Presentation';

        const slideCount = Math.min(Math.max(Number.parseInt(slideCountMatch?.[1] || '6', 10) || 6, 4), 12);
        const audience = audienceMatch ? audienceMatch[1].trim() : 'general audience';
        const projectName = this.toTitleCase(topic);
        const projectSlug = this.slugify(topic) || 'prism-deck';

        return {
            topic,
            audience,
            slideCount,
            projectName,
            projectSlug
        };
    }

    buildOutline(requirements) {
        const { topic, audience, slideCount } = requirements;
        const base = [
            `Why ${topic} matters`,
            `${topic}: key concepts`,
            `${topic}: practical applications`,
            `${topic}: risks and tradeoffs`,
            `${topic}: recommendations for ${audience}`,
            'Closing summary'
        ];

        const outline = [];
        for (let index = 0; index < slideCount; index += 1) {
            outline.push({
                slideNumber: index + 1,
                title: base[index] || `${requirements.projectName}: insight ${index + 1}`,
                bullets: [
                    `Focused point ${index + 1} about ${topic}`,
                    `What ${audience} should understand from this section`,
                    'A concise takeaway to keep the flow clear'
                ]
            });
        }

        return outline;
    }

    buildHtml(requirements, outline) {
        const slidesMarkup = outline.map((slide) => `
      <section class="slide">
        <div class="slide-meta">Slide ${slide.slideNumber}</div>
        <h2>${slide.title}</h2>
        <ul>
          ${slide.bullets.map((bullet) => `<li>${bullet}</li>`).join('')}
        </ul>
      </section>`).join('\n');

        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${requirements.projectName}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=Manrope:wght@400;500;700&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="./slides.css" />
</head>
<body>
  <header class="deck-header">
    <p class="eyebrow">Prism Presentation</p>
    <h1>${requirements.projectName}</h1>
    <p class="lede">Built for ${requirements.audience}. ${requirements.slideCount} slides.</p>
  </header>
  <main class="deck-shell">${slidesMarkup}
  </main>
  <script src="./slides.js"></script>
</body>
</html>`;
    }

    buildCss() {
        return `:root {
  --bg: #f6f3ee;
  --ink: #151515;
  --primary: #0b7285;
  --accent: #ffd166;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: 'Manrope', sans-serif;
  background: radial-gradient(circle at top, rgba(255,209,102,0.35), transparent 35%), var(--bg);
  color: var(--ink);
}
.deck-header {
  padding: 48px 32px 24px;
}
.eyebrow { text-transform: uppercase; letter-spacing: 0.18em; color: var(--primary); font-size: 0.75rem; }
h1, h2 { font-family: 'Space Grotesk', sans-serif; margin: 0 0 16px; }
.deck-shell {
  display: grid;
  gap: 24px;
  padding: 0 32px 48px;
}
.slide {
  background: rgba(255,255,255,0.88);
  border: 1px solid rgba(21,21,21,0.08);
  border-radius: 24px;
  padding: 28px;
  box-shadow: 0 16px 45px rgba(21,21,21,0.08);
}
.slide-meta { color: var(--primary); font-weight: 700; margin-bottom: 12px; }
ul { margin: 0; padding-left: 20px; line-height: 1.7; }
@media (min-width: 900px) {
  .deck-shell { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
    }

    buildJs() {
        return `document.querySelectorAll('.slide').forEach((slide, index) => {
  slide.animate(
    [
      { opacity: 0, transform: 'translateY(20px)' },
      { opacity: 1, transform: 'translateY(0px)' }
    ],
    { duration: 450, delay: index * 80, fill: 'both', easing: 'ease-out' }
  );
});
`;
    }

    buildReadme(requirements) {
        return `# ${requirements.projectName}

Generated by Prism for ${requirements.audience}.

Files:
- index.html
- slides.css
- slides.js
- content.json
- preview.command
- README.md

Open preview.command to launch the deck locally.`;
    }

    buildPreviewCommand() {
        return `#!/bin/bash
cd "$(dirname "$0")"
python3 -m http.server 4173 >/tmp/prism_preview.log 2>&1 &
open "http://localhost:4173/index.html"
`;
    }

    async exportPdfIfRequested(projectDir, runtime = {}, shouldExport = false) {
        if (!shouldExport) {
            return null;
        }

        this.emitProgress(runtime, 'Prism is exporting the PDF.', { phase: 'exporting' });
        const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
        try {
            const page = await browser.newPage();
            await page.goto(`file://${path.join(projectDir, 'index.html')}`, { waitUntil: 'load' });
            const outputPath = path.join(projectDir, 'presentation.pdf');
            await page.pdf({ path: outputPath, format: 'A4', printBackground: true });
            return outputPath;
        } finally {
            await browser.close();
        }
    }

    async run(input, context = {}, runtime = {}) {
        const requirements = this.parseRequirements(input);
        const workspaceRoot = this.getWorkspaceRoot();
        const prismRoot = path.join(workspaceRoot, 'Prism');
        const projectDir = path.join(prismRoot, requirements.projectSlug);
        const outline = this.buildOutline(requirements);
        const exportPdf = /\b(pdf|export pdf)\b/i.test(String(input || ''));

        this.emitProgress(runtime, 'Prism is collecting presentation requirements.', { phase: 'collecting' });
        fs.mkdirSync(projectDir, { recursive: true });

        this.emitProgress(runtime, 'Prism is generating the outline.', { phase: 'outlining' });
        fs.writeFileSync(path.join(projectDir, 'content.json'), JSON.stringify({ requirements, slides: outline }, null, 2));

        this.emitProgress(runtime, 'Prism is building the slide project.', { phase: 'building' });
        fs.writeFileSync(path.join(projectDir, 'index.html'), this.buildHtml(requirements, outline));
        fs.writeFileSync(path.join(projectDir, 'slides.css'), this.buildCss());
        fs.writeFileSync(path.join(projectDir, 'slides.js'), this.buildJs());
        fs.writeFileSync(path.join(projectDir, 'README.md'), this.buildReadme(requirements));
        fs.writeFileSync(path.join(projectDir, 'preview.command'), this.buildPreviewCommand(), { mode: 0o755 });

        const pdfPath = await this.exportPdfIfRequested(projectDir, runtime, exportPdf).catch(() => null);
        const files = fs.readdirSync(projectDir);
        const valid = files.includes('index.html') && files.includes('slides.css') && files.includes('slides.js') && files.includes('content.json');

        this.emitProgress(runtime, 'Prism finished the first presentation draft.', { phase: 'completed' });

        return {
            success: valid,
            agent: 'Prism',
            workflow: 'prism',
            project: {
                name: requirements.projectName,
                path: projectDir,
                files: files.sort(),
                pdfPath
            },
            outline,
            response: `Prism created the presentation for ${requirements.projectName} in ${projectDir}.`
        };
    }
}

module.exports = new PrismWorkflow();
