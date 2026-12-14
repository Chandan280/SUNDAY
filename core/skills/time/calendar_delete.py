from skills._common import S, Result, osa, skill


def _run(ctx, uid: str) -> Result:
    osa('''on run argv
tell application "Calendar"
  repeat with c in calendars
    try
      delete (every event of c whose uid is (item 1 of argv))
    end try
  end repeat
end tell
end run''', uid, timeout=30)
    return Result(True, ctx.t("Event removed.", "Event hata diya."))


SKILL = skill("calendar_delete", "time", "Delete a calendar event by uid (used for Undo).", _run,
              params={"uid": S}, required=["uid"], level="L2", llm=False)
