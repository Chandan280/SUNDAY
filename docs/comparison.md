# How SUNDAY compares

An honest, practical comparison for one student's MacBook Air. "Cloud assistants" means typical voice assistants that send requests to a company server. Details vary by product and change often, so the rows describe *approaches*, not specific products.

| | SUNDAY v2.3 | SUNDAY v1 (`legacy/`) | Typical cloud assistant |
|---|---|---|---|
| Where the thinking happens | On the Mac (qwen3:8b via Ollama); Claude only if you turn it on | On the Mac, slower, no tools | Mostly on company servers |
| Cost | ₹0 (free/open source + free tiers) | ₹0 | Free tier or subscription |
| Hindi / Hinglish / English, mixed in one sentence | Yes; replies in your language and script | Partly | Usually one language per setting |
| Works offline | Mac control, timers, study, maths, files, chat | Partly | Mostly no |
| Controls *your* Mac apps, files, windows | 106 skills, with Undo | A few | Limited to what the vendor allows |
| Safety model | L0/L1/L2/NEVER levels, Yes/No for risky actions, never-list for payments/passwords, injection guard, kill switch | None | Vendor-defined |
| Your data | SQLite on the Mac; export / forget / uninstall; raw audio never stored | Logs on disk | Stored by the vendor per its policy |
| Learns your phrasing | Corrections, learned shortcuts, preferences (all visible + removable) | No | Varies |
| Spoken reply speed | 1.4–1.8 s for commands, 2.5–4 s for open questions | ~5–8 s | Often ~1–2 s (big servers) |
| General knowledge quality | Good for an 8B model; can be wrong on niche facts (e.g. book authors) | Weaker | Usually stronger (much bigger models) |
| Wake word | "Hey Jarvis" now; custom "Hey Sunday" via free Colab | Push-to-talk | Fixed by vendor |
| Phone calls | Not supported (no macOS API) | No | Often yes on their own phones |

**Where SUNDAY wins:** privacy, cost, Hinglish, deep Mac control with Undo, and a safety model you can read in `core/sunday/approvals.py`.
**Where it loses:** raw knowledge and speed on open questions (an 8B local model vs. large server models), and phone integration.
