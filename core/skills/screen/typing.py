"""B8 type text into the front app, and put text on the clipboard (Undo restores the old clipboard)."""
from skills._common import S, Result, osa, recase, run, skill


def _type(ctx, text: str) -> Result:
    text = recase(ctx, text)[:500]
    osa('on run argv\ntell application "System Events" to keystroke (item 1 of argv)\nend run', text)
    return Result(True, ctx.t(f"Typed {len(text)} characters.", f"{len(text)} characters type kar diye."))


def _copy(ctx, text: str) -> Result:
    text = recase(ctx, text)[:5000]
    old = run(["/usr/bin/pbpaste"]).stdout
    run(["/usr/bin/pbcopy"], input=text)
    return Result(True, ctx.t("Copied to the clipboard.", "Clipboard pe copy kar diya."), undo={"skill": "clipboard_set", "args": {"text": old}})


def _set(ctx, text: str) -> Result:
    run(["/usr/bin/pbcopy"], input=text)
    return Result(True, ctx.t("Clipboard restored.", "Clipboard wapas kar diya."))


TYPE = skill(
    "type_text", "screen", "Type text into the app in front (like dictation).", _type,
    examples=["type hello team, running 5 min late", "likho: meeting at 5", "type my email signature"],
    params={"text": {"type": "string", "maxLength": 500}}, required=["text"], level="L1", priority=28, note="Needs Accessibility.",
    patterns=[r"type(?: this| out)?[: ]+(?P<t>.+)", r"(?:ye |yeh )?type (?:karo|kar do)[: ]+(?P<t>.+)", r"(?P<t>.+?) type (?:karo|kar do|kardo)"],
    parse=lambda m, c: {"text": m.group("t").strip()}, summary=lambda a: f"Type: {a.get('text', '')[:60]}")
COPY = skill(
    "clipboard_copy", "screen", "Put text on the clipboard.", _copy,
    examples=["copy my address to clipboard: 12 MG road", "clipboard pe daalo: hello"], params={"text": S}, required=["text"], level="L1", priority=28,
    patterns=[r"(?:copy|put) (?:this )?(?:to|on|in) (?:the )?clipboard[: ]+(?P<t>.+)", r"clipboard (?:pe|par|mein) (?:daalo|daal do|copy karo)[: ]+(?P<t>.+)"],
    parse=lambda m, c: {"text": m.group("t").strip()})
SET = skill("clipboard_set", "screen", "Set clipboard (Undo helper).", _set, params={"text": S}, required=["text"], level="L1", llm=False)
