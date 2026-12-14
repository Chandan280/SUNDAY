from skills._common import Result, skill


def _run(ctx) -> Result:
    from sunday import doctor
    rep = doctor.quick()
    bad = [c for c in rep if not c["ok"]]
    if not bad:
        return Result(True, ctx.t(f"All {len(rep)} checks pass.", f"Saare {len(rep)} checks theek hain."), data=rep)
    return Result(True, ctx.t(f"{len(rep)-len(bad)}/{len(rep)} OK. Problems: ", f"{len(rep)-len(bad)}/{len(rep)} theek. Dikkat: ")
                  + "; ".join(f"{c['name']}: {c['detail']}" for c in bad), data=rep)


SKILL = skill(
    "sunday_status", "self", "Health check: runs `sunday doctor` and reads the result.", _run,
    examples=["sunday status", "health check", "sab theek hai?", "are you ok"],
    level="L0", priority=7, llm=False,
    patterns=[r"(?:sunday )?(?:ka )?(?:status|health check|doctor|diagnostics)(?: (?:batao|dikhao|check karo))?", r"(?:are you ok|sab theek hai(?: na)?|system theek hai)"])
