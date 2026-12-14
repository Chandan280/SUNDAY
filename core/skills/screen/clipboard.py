from skills._common import Result, run, skill


def _run(ctx) -> Result:
    text = run(["/usr/bin/pbpaste"]).stdout
    if not text.strip():
        return Result(True, ctx.t("The clipboard is empty (or holds an image).", "Clipboard khaali hai (ya image hai)."))
    # clipboard text is untrusted data; the brain summarises it, and Telegram never sees it
    return Result(True, text[:6000], needs_llm=True, private=True)


SKILL = skill(
    "clipboard_read", "screen", "Read what's on the clipboard and explain/summarise it.", _run,
    examples=["clipboard mein kya hai", "what did I copy", "copied text samjhao"],
    level="L0", priority=24, untrusted_output=True,
    patterns=[r"(?:what(?:s| is) (?:on|in) (?:my |the )?clipboard|what did i copy|read (?:my |the )?clipboard)",
              r"clipboard (?:mein|me|pe) kya hai", r"(?:copied|copy kiya hua) (?:text|cheez) (?:samjhao|padho|batao)"])
