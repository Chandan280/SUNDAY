from skills._common import E, Result, osa, skill

_GET = {
    "Safari": 'tell application "Safari" to return (name of current tab of front window) & "\n" & (URL of current tab of front window)',
    "Google Chrome": 'tell application "Google Chrome" to return (title of active tab of front window) & "\n" & (URL of active tab of front window)',
}
_CLOSE = {
    "Safari": 'tell application "Safari" to close current tab of front window',
    "Google Chrome": 'tell application "Google Chrome" to close active tab of front window',
}


def _front_browser() -> str | None:
    front = osa('tell application "System Events" to get name of first process whose frontmost is true')
    if front in _GET:
        return front
    for b in _GET:
        if osa(f'tell application "System Events" to (exists process "{b}")') == "true":
            return b
    return None


def _run(ctx, action: str = "read") -> Result:
    b = _front_browser()
    if not b:
        return Result(False, ctx.t("No Safari or Chrome window is open.", "Safari ya Chrome khula nahi hai."))
    if action == "close":
        osa(_CLOSE[b])
        return Result(True, ctx.t("Closed the tab.", "Tab band kar diya."))
    title, _, url = osa(_GET[b]).partition("\n")
    ctx.remember("url", url)
    if action == "url":
        return Result(True, f"{title}\n{url}", private=True)
    return Result(True, f"Page: {title}\nURL: {url}", needs_llm=True, private=True)


def _parse(m, ctx):
    t = m.group(0)
    if any(w in t for w in ("close", "band")):
        return {"action": "close"}
    if any(w in t for w in ("url", "link")):
        return {"action": "url"}
    return {"action": "read"}


SKILL = skill(
    "browser_tab", "web", "Read the current Safari/Chrome tab title + URL, or close the current tab.", _run,
    examples=["ye kaunsi site hai", "is tab ka link do", "close this tab", "ye tab band karo"],
    params={"action": E("read", "url", "close")}, level="L0", priority=28, untrusted_output=True,
    level_fn=lambda a: "L1" if a.get("action") == "close" else "L0",
    patterns=[r"(?:close|band karo|band kardo|band kar do) (?:this|current|ye|is) tab|(?:this|current|ye|is) tab (?:close|band) (?:karo|kardo|kar do)",
              r"(?:what(?:s| is) (?:this|the current) (?:page|site|tab)|ye kaunsi site hai|ye kya page hai)",
              r"(?:copy |give me |share )?(?:the |this |is )?(?:tab|page)(?: ka)? (?:url|link)(?: do| batao| dikhao)?|(?:current|this) (?:url|link)"],
    parse=_parse)
