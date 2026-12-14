import time

from skills._common import Result, run, skill
from sunday import config


def ocr_image(path) -> str:
    import Quartz  # type: ignore
    import Vision  # type: ignore
    from Foundation import NSURL  # type: ignore

    src = Quartz.CGImageSourceCreateWithURL(NSURL.fileURLWithPath_(str(path)), None)
    img = Quartz.CGImageSourceCreateImageAtIndex(src, 0, None)
    req = Vision.VNRecognizeTextRequest.alloc().init()
    req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate)
    req.setUsesLanguageCorrection_(True)
    try:
        req.setRecognitionLanguages_(["en-US", "hi-IN"])
    except Exception:
        pass
    h = Vision.VNImageRequestHandler.alloc().initWithCGImage_options_(img, None)
    ok, err = h.performRequests_error_([req], None)
    if not ok:
        raise RuntimeError(f"OCR failed: {err}")
    return "\n".join(o.topCandidates_(1)[0].string() for o in (req.results() or []))


def _run(ctx) -> Result:
    config.ensure_dirs()
    p = config.TMP_DIR / f"ocr-{int(time.time()*1000)}.png"
    r = run(["/usr/sbin/screencapture", "-x", "-m", str(p)], timeout=10)
    if r.returncode != 0 or not p.exists():
        return Result(False, ctx.t("I can't see the screen — grant Screen Recording.", "Screen nahi dikh rahi — Screen Recording permission do."))
    try:
        txt = ocr_image(p)
    finally:
        p.unlink(missing_ok=True)  # screenshots stay local and are not kept
    if not txt.strip():
        return Result(True, ctx.t("I don't see any text on screen.", "Screen pe koi text nahi dikh raha."))
    return Result(True, txt[:6000], needs_llm=True)


SKILL = skill(
    "read_screen", "screen", "Read the text on screen (local macOS Vision OCR) and explain/answer about it.", _run,
    examples=["screen pe kya hai", "ye error samjhao", "read my screen", "what's on my screen", "screen padho"],
    level="L0", priority=19, untrusted_output=True,
    patterns=[r"(?:read (?:my |the )?screen|screen (?:padho|padh ke batao|read karo|dekho)|what(?:s| is) on (?:my |the )?screen|screen (?:pe|par) kya (?:hai|likha hai|dikh raha hai))",
              r"(?:ye|yeh|is|this) (?:error|code|message|screen) (?:samjhao|explain karo|kya hai|ka matlab)",
              r"explain (?:this|the) (?:error|screen|code)(?: on (?:my )?screen)?"])
