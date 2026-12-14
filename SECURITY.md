# SUNDAY v2 — Security model

Sunday can control a Mac, read the screen and send messages, so it is built like a privileged local service.

## Assets
- Control of the Mac: apps, files, Mail, Messages, Terminal, Calendar.
- Personal data: memory (facts, preferences, summaries), activity log, calendar and reminders, screen contents.
- Secrets: Telegram bot token, Telegram user id, backup key, local API token.

## Trust boundaries and threats

| # | Boundary / threat | Mitigation | Where |
|---|---|---|---|
| T1 | **Other local processes or web pages** calling the core API (CSRF, DNS rebinding) | Binds `127.0.0.1` only. 256-bit bearer token in `~/Library/Application Support/Sunday/token` (0600, dir 0700), compared in constant time. `Host` header allow-list (DNS-rebinding defence). CORS allows only Tauri origins, never `*`. No OpenAPI/docs endpoints. | `core/sunday/server.py` |
| T2 | **Strangers on Telegram** | Long polling (no open ports or webhooks). Exactly one allow-listed user id. Every other sender, including inline-button callbacks, is ignored and logged to `ignored_senders`. Group chats are ignored even for the owner. | `telegram/bot.py`, `tests/test_telegram_allowlist.py` |
| T3 | **Prompt injection** from web pages, emails, files, PDFs, OCR, clipboard and forwarded messages | All such content is wrapped in `<<<UNTRUSTED source=…>>>` delimiters, and delimiter look-alikes inside it are neutralised. A turn that has ingested untrusted content is *tainted*, and **every** skill call in a tainted turn is forced to L2 (explicit Yes/No). Untrusted attachments skip the fast path entirely. | `core/sunday/guard.py`, `approvals.decide_level`, `tests/test_guard.py` |
| T4 | **Model misbehaviour or hallucinated tool calls** | The LLM only sees a fixed list of 12 skills. Arguments are schema-validated (types, ranges, enums, lengths) and unknown arguments are dropped. NEVER-level skills are not offered, and planned skills are refused. | `skillkit.validate_args`, `engine.py` |
| T5 | **Arbitrary command execution** | No `shell=True` anywhere. AppleScript receives user data only as `argv` items, never by string interpolation. Terminal commands exist only as an L2 skill that shows the full command before it runs. | `skills/_common.py` |
| T6 | **Path traversal / sensitive files** | File skills resolve paths and only allow `~` or `/Volumes`. They deny `~/Library`, `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.config`, `/System`, `/usr`, `/private` and similar. | `skills/_common.safe_path` |
| T7 | **SQL injection** | Every query is parameterised. FTS5 queries are built from quoted word tokens only. | `db.py`, `memory.py`, `tests/test_memory.py::test_fts_injection_safe` |
| T8 | **Secrets leaking** | Secrets are stored in the macOS Keychain (`keyring`, service `sunday-v2`), with `.env` as a gitignored fallback. Log filters redact bot-token patterns and known secret values. httpx request logging is silenced because Telegram URLs contain the token. Private results such as the Wi-Fi password are never forwarded to Telegram. | `secrets.py`, `server._setup_logging`, `telegram/bot.py` |
| T9 | **Someone else talking to the Mac** | (v2.2) A local speaker-verification check runs. Unknown voices may run L0 skills only. Meeting mode turns the mic off. | `engine.run_skill(speaker_ok=…)` |
| T10 | **Dangerous requests even from Chandan** | The NEVER list refuses payments, UPI and banking, purchases, entering passwords or OTPs, public social posts, and disabling the firewall, Gatekeeper, FileVault or SIP. | `skills/self/refuse.py` |
| T11 | **Runaway actions** | Kill switch: "stop/ruko", Telegram `/stop` or ⌘. cancels running tasks, audio and all pending approvals. Approvals expire after 15 minutes. The first decision wins (an atomic DB update), so a Mac + Telegram double-tap can't run an action twice. | `control.stop_all`, `approvals.decide` |
| T12 | **Claude bridge** | Only the official `claude -p` CLI is used, with a timeout. `ANTHROPIC_API_KEY` is stripped from its environment so it can never bill an API key silently. The Claude website and app UI are never automated. | `claude_bridge.py` |
| T13 | **Privacy** | Raw audio is never stored: recordings stay in memory and temp files are deleted right after decoding. OCR screenshots are deleted immediately. Logs rotate after 30 days. Backups are AES-256 (openssl, PBKDF2 200k) with the key in the Keychain. Forgetting a memory also scrubs it from stored messages and summaries, so it can't reach future training sets. | `ears.py`, `read_screen.py`, `cli.backup`, `memory.forget` |

## Approval levels
- **L0**: runs immediately. Safe and reversible (open an app, volume, music).
- **L1**: runs, then shows what it did with **Undo** (move a file, create a reminder, change a setting).
- **L2**: always asks Yes/No first, on the Mac quick bar, the Dashboard or Telegram inline buttons. Covers sending, deleting, terminal, git push, shutdown/restart/logout, force quit, anything costing money, and *any* action while untrusted content is in context.
- **NEVER**: refuses politely and explains why.

Every executed skill, including refusals, is written to the activity log (`actions` table), with an undo spec where possible.

## Not defended against (be honest)
- A local attacker who already runs code as your user can read the token file and the SQLite DB. That's equivalent to owning the account.
- A compromised Ollama model file. Only pull models from the official Ollama registry.
- macOS TCC prompts are approved by the user. Sunday never clicks them.

## Reporting
This is a personal project. Open a GitHub issue without exploit details, or contact the owner directly.
