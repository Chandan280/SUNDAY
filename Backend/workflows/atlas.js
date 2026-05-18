const os = require('os');
const path = require('path');
const fileTool = require('../tools/fileTool');

class AtlasWorkflow {
    constructor() {
        this.name = 'Atlas';
    }

    isWebsiteRequest(input = '') {
        const normalized = String(input).trim().toLowerCase();
        if (!normalized) {
            return false;
        }

        return /\b(website|web site|webpage|web page|landing page|portfolio|site)\b/.test(normalized)
            && /\b(build|create|make|design|develop)\b/.test(normalized);
    }

    emitProgress(runtime = {}, content = '', details = {}) {
        if (typeof runtime.emitEvent !== 'function') {
            return;
        }

        runtime.emitEvent('task_progress', content, {
            agent: 'atlas',
            workflow: 'atlas',
            ...details
        });
    }

    getWorkspaceRoot() {
        return process.env.SUNDAY_WORKSPACE_DIR || path.join(os.homedir(), 'Desktop', 'Sunday Workspace');
    }

    formatDisplayPath(filePath = '') {
        const homeDir = os.homedir();
        if (filePath.startsWith(`${homeDir}${path.sep}`)) {
            return `~/${path.relative(homeDir, filePath)}`;
        }

        return filePath;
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
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }

    parseRequirements(input = '') {
        const normalized = String(input).trim();
        const lower = normalized.toLowerCase();
        const subjectMatch = normalized.match(/\b(?:for|about)\s+(.+)$/i);
        const rawSubject = subjectMatch
            ? subjectMatch[1].replace(/\bwebsite\b.*$/i, '').trim()
            : normalized
                .replace(/^(build|create|make|design|develop)\s+/i, '')
                .replace(/\b(a|an)\b/gi, ' ')
                .replace(/\b(website|web site|webpage|web page|landing page|portfolio|site)\b/gi, ' ')
                .replace(/\s+/g, ' ')
                .trim();

        const subject = rawSubject || 'Sunday Project';
        const projectName = this.toTitleCase(subject);
        const projectSlug = this.slugify(subject) || 'atlas-site';

        let template = 'landing';
        if (/\bportfolio\b/.test(lower)) {
            template = 'portfolio';
        } else if (/\b(startup|saas|product|app)\b/.test(lower)) {
            template = 'product';
        } else if (/\b(agency|studio|consulting|business|company)\b/.test(lower)) {
            template = 'business';
        }

        const accent = template === 'portfolio'
            ? { primary: '#ff7a18', secondary: '#ffb347', ink: '#101321', paper: '#fff8ef' }
            : template === 'product'
                ? { primary: '#00a896', secondary: '#02c39a', ink: '#061826', paper: '#f4fffd' }
                : template === 'business'
                    ? { primary: '#005f73', secondary: '#0a9396', ink: '#0b1320', paper: '#f0fbff' }
                    : { primary: '#e85d04', secondary: '#ffba08', ink: '#16161d', paper: '#fff7ef' };

        const heroLabel = template === 'portfolio'
            ? 'Selected work'
            : template === 'product'
                ? 'Ship faster'
                : template === 'business'
                    ? 'Built for trust'
                    : 'Launch with clarity';

        return {
            projectName,
            projectSlug,
            template,
            subject,
            accent,
            heroLabel,
            audience: /customers|clients|users|recruiters/i.test(lower)
                ? 'target visitors'
                : 'new visitors'
        };
    }

    buildIndexHtml(requirements) {
        const { projectName, template, heroLabel, subject } = requirements;
        const summary = template === 'portfolio'
            ? `${projectName} is presented as a focused portfolio experience with featured work, credibility, and a clear contact path.`
            : template === 'product'
                ? `${projectName} is framed as a crisp product landing page with benefits, proof points, and a strong call to action.`
                : template === 'business'
                    ? `${projectName} is positioned as a business-ready site with services, process, and trust-building sections.`
                    : `${projectName} is introduced with a clean landing-page structure built for clarity and quick understanding.`;

        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${projectName}</title>
  <meta name="description" content="${summary}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=Manrope:wght@400;500;700&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <div class="page-shell">
    <header class="topbar">
      <div class="brand">${projectName}</div>
      <nav class="nav">
        <a href="#story">Story</a>
        <a href="#highlights">Highlights</a>
        <a href="#contact">Contact</a>
      </nav>
    </header>

    <main>
      <section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">${heroLabel}</p>
          <h1>${projectName}</h1>
          <p class="lede">${summary}</p>
          <div class="hero-actions">
            <a class="primary-btn" href="#contact">Start a Conversation</a>
            <a class="secondary-btn" href="#highlights">See More</a>
          </div>
        </div>
        <div class="hero-card">
          <p class="card-label">Snapshot</p>
          <h2>${projectName}</h2>
          <p>Custom website scaffold created by Atlas for ${subject}.</p>
          <ul>
            <li>Responsive single-page layout</li>
            <li>Animated hero and section reveals</li>
            <li>Easy-to-edit HTML, CSS, and JS</li>
          </ul>
        </div>
      </section>

      <section class="story" id="story">
        <div>
          <p class="section-tag">Story</p>
          <h2>A website foundation you can actually build on.</h2>
        </div>
        <p class="section-copy">This first version is intentionally practical: it looks polished, loads fast, and gives you a strong front door for ${projectName}. You can expand the content, swap the imagery, and keep refining it without rebuilding from scratch.</p>
      </section>

      <section class="grid-section" id="highlights">
        <article class="feature-card">
          <p class="feature-index">01</p>
          <h3>Clear first impression</h3>
          <p>Hero messaging, visual rhythm, and a concise call to action help visitors understand the site in seconds.</p>
        </article>
        <article class="feature-card">
          <p class="feature-index">02</p>
          <h3>Sections with purpose</h3>
          <p>Every block has a job: introduce the brand, build trust, and guide visitors toward the next step.</p>
        </article>
        <article class="feature-card">
          <p class="feature-index">03</p>
          <h3>Editable by design</h3>
          <p>The structure stays approachable so you can replace copy, tune colors, and continue iterating quickly.</p>
        </article>
      </section>

      <section class="cta-band" id="contact">
        <div>
          <p class="section-tag">Next Step</p>
          <h2>Ready to turn this into the final version?</h2>
        </div>
        <a class="primary-btn" href="mailto:hello@example.com">hello@example.com</a>
      </section>
    </main>
  </div>

  <script src="./script.js"></script>
</body>
</html>
`;
    }

    buildStylesCss(requirements) {
        const { accent } = requirements;

        return `:root {
  --bg: ${accent.paper};
  --ink: ${accent.ink};
  --primary: ${accent.primary};
  --secondary: ${accent.secondary};
  --panel: rgba(255, 255, 255, 0.72);
  --border: rgba(16, 19, 33, 0.12);
  --shadow: 0 24px 80px rgba(16, 19, 33, 0.12);
}

* {
  box-sizing: border-box;
}

html {
  scroll-behavior: smooth;
}

body {
  margin: 0;
  min-height: 100vh;
  font-family: "Manrope", sans-serif;
  color: var(--ink);
  background:
    radial-gradient(circle at top left, rgba(255,255,255,0.95), transparent 40%),
    linear-gradient(140deg, rgba(255,255,255,0.92), rgba(255,255,255,0.7)),
    linear-gradient(120deg, ${accent.secondary}22, ${accent.primary}12);
}

.page-shell {
  width: min(1120px, calc(100% - 32px));
  margin: 0 auto;
  padding: 24px 0 64px;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 18px 20px;
  border: 1px solid var(--border);
  border-radius: 24px;
  background: var(--panel);
  backdrop-filter: blur(14px);
  box-shadow: var(--shadow);
}

.brand,
h1,
h2,
h3 {
  font-family: "Space Grotesk", sans-serif;
}

.brand {
  font-size: 1.05rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.nav {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}

.nav a,
.secondary-btn {
  color: var(--ink);
  text-decoration: none;
}

.hero {
  display: grid;
  grid-template-columns: 1.2fr 0.9fr;
  gap: 28px;
  padding: 44px 0 28px;
  align-items: stretch;
}

.hero-copy,
.hero-card,
.feature-card,
.story,
.cta-band {
  border: 1px solid var(--border);
  border-radius: 28px;
  background: var(--panel);
  backdrop-filter: blur(14px);
  box-shadow: var(--shadow);
}

.hero-copy {
  padding: 40px;
}

.eyebrow,
.section-tag,
.card-label,
.feature-index {
  margin: 0 0 12px;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--primary);
}

h1 {
  margin: 0;
  font-size: clamp(3rem, 9vw, 5.6rem);
  line-height: 0.92;
}

.lede,
.section-copy,
.hero-card p,
.feature-card p {
  font-size: 1.02rem;
  line-height: 1.75;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin-top: 26px;
}

.primary-btn,
.secondary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 14px 22px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-weight: 700;
  text-decoration: none;
}

.primary-btn {
  color: #fff;
  background: linear-gradient(120deg, var(--primary), var(--secondary));
}

.secondary-btn {
  border-color: var(--border);
  background: rgba(255, 255, 255, 0.62);
}

.hero-card {
  padding: 28px;
  position: relative;
  overflow: hidden;
}

.hero-card::after {
  content: "";
  position: absolute;
  inset: auto -40px -80px auto;
  width: 180px;
  height: 180px;
  border-radius: 50%;
  background: linear-gradient(120deg, ${accent.primary}33, ${accent.secondary}55);
  filter: blur(8px);
}

.hero-card ul {
  position: relative;
  z-index: 1;
  padding-left: 18px;
  line-height: 1.8;
}

.story,
.cta-band {
  display: grid;
  gap: 20px;
  padding: 28px 30px;
  margin-top: 22px;
}

.grid-section {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 22px;
  margin-top: 22px;
}

.feature-card {
  padding: 24px;
  transform: translateY(12px);
  opacity: 0;
  transition: transform 500ms ease, opacity 500ms ease;
}

.feature-card.visible {
  transform: translateY(0);
  opacity: 1;
}

.cta-band {
  grid-template-columns: 1fr auto;
  align-items: center;
}

@media (max-width: 900px) {
  .hero,
  .grid-section,
  .cta-band {
    grid-template-columns: 1fr;
  }

  .hero-copy,
  .hero-card,
  .story,
  .cta-band,
  .feature-card {
    padding: 24px;
  }

  .topbar {
    flex-direction: column;
    align-items: flex-start;
  }
}
`;
    }

    buildScriptJs() {
        return `const cards = document.querySelectorAll('.feature-card');

const observer = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      entry.target.classList.add('visible');
    }
  });
}, { threshold: 0.18 });

cards.forEach((card, index) => {
  card.style.transitionDelay = \`\${index * 120}ms\`;
  observer.observe(card);
});
`;
    }

    buildReadme(requirements, projectDir) {
        const displayDir = this.formatDisplayPath(projectDir);
        return `# ${requirements.projectName}

Atlas created this website scaffold for you.

## Files
- \`index.html\`
- \`styles.css\`
- \`script.js\`
- \`preview.command\`

## Preview
1. Open the folder: \`${displayDir}\`
2. Double-click \`preview.command\`, or run:
   \`python3 -m http.server 4173\`
3. Visit [http://localhost:4173](http://localhost:4173)

## Notes
- This is a static, zero-dependency site for fast V1 generation.
- You can edit the copy, colors, and sections directly.
`;
    }

    buildPreviewScript() {
        return `#!/bin/zsh
cd "$(dirname "$0")"
python3 -m http.server 4173
`;
    }

    async writeProjectFiles(projectDir, files = []) {
        const created = [];

        const dirResult = await fileTool.createDirectory(projectDir);
        if (!dirResult.success) {
            throw new Error(dirResult.error || 'Failed to create Atlas project directory');
        }

        for (const file of files) {
            const result = await fileTool.writeFile(path.join(projectDir, file.name), file.content, false);
            if (!result.success) {
                throw new Error(result.error || `Failed to write ${file.name}`);
            }
            created.push(path.join(projectDir, file.name));
        }

        return created;
    }

    async run(input, context = {}, runtime = {}) {
        const requirements = this.parseRequirements(input);
        const workspaceRoot = this.getWorkspaceRoot();
        const atlasRoot = path.join(workspaceRoot, 'Atlas');
        const projectDir = path.join(atlasRoot, requirements.projectSlug);

        this.emitProgress(runtime, 'Atlas is collecting website requirements.', {
            phase: 'requirements',
            project: requirements.projectName,
            template: requirements.template
        });

        this.emitProgress(runtime, `Atlas picked the ${requirements.template} website template.`, {
            phase: 'template',
            project: requirements.projectName,
            template: requirements.template
        });

        const files = [
            { name: 'index.html', content: this.buildIndexHtml(requirements) },
            { name: 'styles.css', content: this.buildStylesCss(requirements) },
            { name: 'script.js', content: this.buildScriptJs(requirements) },
            { name: 'README.md', content: this.buildReadme(requirements, projectDir) },
            { name: 'preview.command', content: this.buildPreviewScript() }
        ];

        this.emitProgress(runtime, 'Atlas is generating the website files.', {
            phase: 'generate',
            project: requirements.projectName,
            file_count: files.length
        });

        const createdFiles = await this.writeProjectFiles(projectDir, files);

        this.emitProgress(runtime, 'Atlas finished the first website draft for you.', {
            phase: 'complete',
            project: requirements.projectName,
            path: projectDir
        });

        return {
            success: true,
            agent: this.name,
            workflow: 'atlas',
            response: `Atlas created a ${requirements.template} website for you and saved it to ${this.formatDisplayPath(projectDir)}.`,
            project: {
                name: requirements.projectName,
                template: requirements.template,
                path: projectDir,
                displayPath: this.formatDisplayPath(projectDir),
                files: createdFiles.map(filePath => ({
                    path: filePath,
                    displayPath: this.formatDisplayPath(filePath)
                })),
                previewCommand: 'python3 -m http.server 4173'
            }
        };
    }
}

module.exports = new AtlasWorkflow();
