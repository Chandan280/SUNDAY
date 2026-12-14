# Remote access: iPhone, via Tailscale (free)

SUNDAY's core never listens on the network. It stays on `127.0.0.1:8765`.
Remote access goes only through **`tailscale serve`**, which puts an HTTPS proxy on your private tailnet.
Nothing is exposed to the public internet.

A remote request must pass all three:
1. it comes from a device on your tailnet,
2. its Tailscale login is on `remote_allow`, and
3. it carries the SUNDAY token.

Remotely, only `/health`, `/v1/ask` and `/v1/approvals` are reachable.
L2 actions still wait for a Yes in the app or on Telegram.

## One-time setup (≈5 min)
1. Open **Tailscale** from Applications on the Mac and sign in (free plan).
   Then install Tailscale on the iPhone and sign in with the same account.
2. In Terminal:
   ```bash
   sunday remote allow YOUR_TAILSCALE_LOGIN      # e.g. you@gmail.com
   sunday remote on
   sunday remote status                          # shows https://<mac-name>.<tailnet>.ts.net
   ```
3. Get the token: `cat ~/Library/Application\ Support/Sunday/token`
   (keep it private; you can AirDrop it to yourself).

## iPhone Shortcut "Hey Sunday"
In the Shortcuts app, create a new shortcut with these actions:
1. **Dictate Text** (Language: Hindi or English; Stop: After Pause).
2. **Get Contents of URL**
   - URL: `https://<mac-name>.<tailnet>.ts.net/v1/ask`
   - Method: POST
   - Headers: `Authorization` = `Bearer <token>`
   - Request Body: JSON, `text` = *Dictated Text*, `origin` = `shortcut`, `session` = `iphone`
3. **Get Dictionary Value** `text` from *Contents of URL*.
4. **Speak Text** (or Show Result).

Name it "Sunday" and say "Hey Siri, Sunday".

To turn remote access off: `sunday remote off`.
