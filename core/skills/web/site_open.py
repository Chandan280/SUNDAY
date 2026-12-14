import re

from skills._common import S, Result, run, skill
from sunday import learning

SITES = {"youtube": "https://www.youtube.com", "github": "https://github.com", "gmail": "https://mail.google.com",
         "google": "https://www.google.com", "instagram": "https://www.instagram.com", "linkedin": "https://www.linkedin.com",
         "chatgpt": "https://chatgpt.com", "netflix": "https://www.netflix.com", "amazon": "https://www.amazon.in",
         "twitter": "https://x.com", "x": "https://x.com", "stackoverflow": "https://stackoverflow.com",
         "bunkr": "https://bunkr.co.in", "vercel": "https://vercel.com/dashboard", "leetcode": "https://leetcode.com",
         "hackthebox": "https://app.hackthebox.com", "tryhackme": "https://tryhackme.com", "wikipedia": "https://wikipedia.org",
         "upes": "https://www.upes.ac.in", "maps": "https://maps.google.com", "drive": "https://drive.google.com"}
_DOMAIN = re.compile(r"^(?:https?://)?([a-z0-9-]+\.)+[a-z]{2,}(?:/\S*)?$", re.I)


def _run(ctx, site: str, browser: str = "") -> Result:
    s = site.strip().lower()
    url = SITES.get(s.replace(" ", "").replace(".com", ""))
    if not url and _DOMAIN.match(s):
        url = s if s.startswith("http") else "https://" + s
    if not url:
        return Result(False, ctx.t(f"I don't know the site “{site}”.", f"“{site}” site nahi pata."))
    app = browser or learning.pref("browser", "Safari") or "Safari"
    if browser:
        learning.note_pref("browser", browser)
    run(["/usr/bin/open", "-a", app, url])
    return Result(True, ctx.t(f"Opened {url.split('//')[1].split('/')[0]}.", f"{url.split('//')[1].split('/')[0]} khol diya."))


def _parse(m, ctx):
    s = m.group("s").strip()
    s = re.sub(r"\s+(?:website|site|\.com)$", "", s)
    b = "Google Chrome" if m.groupdict().get("chrome") else ""
    key = s.replace(" ", "").replace(".com", "")
    if key in SITES or _DOMAIN.match(s):
        return {"site": s, "browser": b} if b else {"site": s}
    return None


SKILL = skill(
    "site_open", "web", "Open a website in the browser (Safari default, Chrome if asked).", _run,
    examples=["github kholo", "open youtube", "gmail open karo", "chrome mein linkedin kholo", "open bunkr.co.in"],
    params={"site": S, "browser": S}, required=["site"], level="L0", priority=39,
    patterns=[r"(?:(?P<chrome>chrome) (?:mein|me|pe|par) )?{OPEN} (?P<s>[a-z0-9 .\-/]+?)(?: (?:website|site))?(?: (?:in|on) (?P<chrome2>chrome))?",
              r"(?:(?P<chrome>chrome) (?:mein|me|pe|par) )?(?P<s>[a-z0-9 .\-/]+?)(?: (?:website|site))? {OPEN}(?: {DO})?"],
    parse=_parse)
