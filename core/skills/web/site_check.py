import time

import httpx

from skills._common import S, Result, skill


def check(url: str) -> dict:
    if not url.startswith("http"):
        url = "https://" + url
    t0 = time.perf_counter()
    try:
        r = httpx.get(url, timeout=8, follow_redirects=True)
        return {"url": url, "up": r.status_code < 500, "status": r.status_code, "ms": int((time.perf_counter() - t0) * 1000)}
    except Exception as e:
        return {"url": url, "up": False, "status": type(e).__name__, "ms": None}


def _run(ctx, site: str = "bunkr.co.in") -> Result:
    c = check(site)
    if c["up"]:
        return Result(True, ctx.t(f"{site} is up ({c['status']}, {c['ms']} ms).", f"{site} chal rahi hai ({c['status']}, {c['ms']} ms)."), data=c)
    return Result(True, ctx.t(f"{site} looks DOWN ({c['status']}).", f"{site} DOWN lag rahi hai ({c['status']})."), data=c)


def _parse(m, ctx):
    s = (m.groupdict().get("s") or "bunkr.co.in").strip()
    if s in ("my site", "meri site", "bunkr", "website", "meri website"):
        s = "bunkr.co.in"
    return {"site": s}


SKILL = skill(
    "site_check", "web", "Check whether a website is up.", _run,
    examples=["is bunkr up", "meri site chal rahi hai?", "check if github.com is down", "bunkr.co.in up hai kya"],
    params={"site": S}, level="L0", priority=18,
    patterns=[r"(?:is )?(?P<s>[a-z0-9\-]+\.[a-z.]{2,}|bunkr|my site|meri site|meri website|site) (?:up|down|chal rahi hai|chal raha hai|working)(?: hai)?(?: kya)?",
              r"(?:check (?:if|whether) )?(?P<s>[a-z0-9.\-]+\.[a-z]{2,}|bunkr|my site) (?:is )?(?:up|down)",
              r"(?:check|status of) (?P<s>[a-z0-9.\-]+\.[a-z]{2,}|my site|bunkr)"],
    parse=_parse)
