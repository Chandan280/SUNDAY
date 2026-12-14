"""B2 Bluetooth on/off/status via blueutil (free, Homebrew). Turning it off can drop a keyboard/mouse → L2."""
import shutil

from skills._common import B, Result, run, skill

BU = shutil.which("blueutil") or "/opt/homebrew/bin/blueutil"


def _bu(*a: str) -> str:
    p = run([BU, *a], timeout=8)
    if p.returncode != 0:
        if "access" in (p.stderr or "").lower() or p.returncode in (-6, 134):
            raise PermissionError("allow Bluetooth for Sunday: System Settings → Privacy & Security → Bluetooth")
        raise RuntimeError((p.stderr or "blueutil failed")[:200])
    return p.stdout.strip()


def _run(ctx, on: bool | None = None) -> Result:
    if on is None:
        st = _bu("-p") == "1"
        return Result(True, ctx.t(f"Bluetooth is {'on' if st else 'off'}.", f"Bluetooth {'chalu' if st else 'band'} hai."))
    prev = _bu("-p") == "1"
    _bu("-p", "1" if on else "0")
    return Result(True, ctx.t(f"Bluetooth {'on' if on else 'off'}.", f"Bluetooth {'chalu' if on else 'band'} kar diya."),
                  undo={"skill": "bluetooth", "args": {"on": prev}})


SKILL = skill(
    "bluetooth", "system", "Bluetooth on / off / status.", _run,
    examples=["bluetooth on karo", "turn off bluetooth", "is bluetooth on"], params={"on": B}, level="L1",
    level_fn=lambda a: "L2" if a.get("on") is False else ("L0" if a.get("on") is None else "L1"), priority=26,
    status="partial", note="Needs blueutil (installed) and the Bluetooth privacy permission for Sunday.",
    patterns=[r"(?:turn |switch )?(?P<on>on) (?:the )?bluetooth|bluetooth (?P<on2>on|chalu|enable)(?: karo| kardo| kar do)?",
              r"(?:turn |switch )?off (?:the )?bluetooth|bluetooth (?:off|band|disable)(?: karo| kardo| kar do)?",
              r"(?P<q>is bluetooth on|bluetooth (?:status|on hai kya|chalu hai kya))"],
    parse=lambda m, c: {"on": None} if m.groupdict().get("q") else {"on": bool(m.groupdict().get("on") or m.groupdict().get("on2"))})
