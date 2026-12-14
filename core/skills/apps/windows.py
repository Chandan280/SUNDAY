"""B1 windows: minimize, full screen, close window, hide, switch app, tile left/right; force quit (L2)."""
from skills._common import E, S, Result, osa, run, skill
from skills.apps._resolve import resolve, running

_KEYS = {"minimize": ('"m"', "command down"), "fullscreen": ('"f"', "control down, command down"),
         "close": ('"w"', "command down"), "hide": ('"h"', "command down"), "new_window": ('"n"', "command down")}
_FN = {"tile_left": "Move Window to Left Side of Screen", "tile_right": "Move Window to Right Side of Screen"}


def _front() -> str:
    return osa('tell application "System Events" to get name of first application process whose frontmost is true')


def _win(ctx, action: str) -> Result:
    app = _front()
    if action in _KEYS:
        k, mods = _KEYS[action]
        osa(f'tell application "System Events" to keystroke {k} using {{{mods}}}')
    elif action in _FN:
        # macOS 15+ Window menu items; argv keeps names out of the script text
        osa('on run argv\ntell application "System Events" to tell (first process whose frontmost is true) to '
            'click menu item (item 1 of argv) of menu 1 of menu bar item "Window" of menu bar 1\nend run', _FN[action])
    msg = {"minimize": ("Minimized {a}.", "{a} minimize kar diya."), "fullscreen": ("Toggled full screen for {a}.", "{a} full screen toggle kiya."),
           "close": ("Closed the {a} window.", "{a} ki window band ki."), "hide": ("Hid {a}.", "{a} chhupa diya."),
           "new_window": ("New {a} window.", "{a} ki nayi window."), "tile_left": ("{a} on the left half.", "{a} left side pe."),
           "tile_right": ("{a} on the right half.", "{a} right side pe.")}[action]
    return Result(True, ctx.t(msg[0].format(a=app), msg[1].format(a=app)))


def _force(ctx, name: str) -> Result:
    app = resolve(name) or name
    if app not in running():
        return Result(True, ctx.t(f"{app} isn't running.", f"{app} chal hi nahi raha."))
    p = run(["/usr/bin/pkill", "-9", "-x", app])
    return Result(p.returncode == 0, ctx.t(f"Force quit {app}." if p.returncode == 0 else f"Couldn't force quit {app}.",
                                           f"{app} force quit kar diya." if p.returncode == 0 else f"{app} force quit nahi hua."),
                  undo={"skill": "app_open", "args": {"name": app}})


WIN = skill(
    "window", "apps", "Front window: minimize, fullscreen, close, hide, new window, tile left/right.", _win,
    examples=["minimize this window", "full screen karo", "window band karo", "isko left side pe rakho", "hide this app"],
    params={"action": E(*_KEYS, *_FN)}, required=["action"], level="L0", priority=30,
    level_fn=lambda a: "L1" if a.get("action") == "close" else "L0", note="Needs Accessibility.",
    patterns=[r"(?:window )?(?P<minimize>minimi[sz]e|chhota karo|chhoti karo|neeche karo)(?: (?:this|the|ye|yeh))?(?: window)?", r"(?:window )?(?P<minimize2>minimi[sz]e)(?: karo| kardo)?",
              r"(?P<fullscreen>full ?screen|bada karo)(?: (?:karo|kardo|kar do|mode|toggle))?", r"(?:make (?:it|this) )?(?P<fullscreen2>full ?screen)",
              r"(?:close (?:this|the) window|(?:ye |yeh )?window band (?:karo|kardo|kar do))(?P<close>)",
              r"(?P<hide>hide)(?: (?:this|the))?(?: app| window)?|(?P<hide2>chhupa (?:do|dena))",
              r"(?P<new>new window|nayi window)(?: (?:kholo|open karo))?",
              r"(?:move |put |rakho |snap )?(?:this |isko |ise |window |this window )?(?:to |on |ko )?(?:the )?(?P<left>left)(?: side| half)?(?: (?:pe|par|mein))?(?: (?:rakho|karo|kar do))?",
              r"(?:move |put |rakho |snap )?(?:this |isko |ise |window |this window )?(?:to |on |ko )?(?:the )?(?P<right>right)(?: side| half)?(?: (?:pe|par|mein))?(?: (?:rakho|karo|kar do))?"],
    parse=lambda m, c: {"action": next(a for k, a in (("minimize", "minimize"), ("minimize2", "minimize"), ("fullscreen", "fullscreen"), ("fullscreen2", "fullscreen"),
                                                    ("close", "close"), ("hide", "hide"), ("hide2", "hide"), ("new", "new_window"), ("left", "tile_left"),
                                                    ("right", "tile_right")) if m.groupdict().get(k) is not None)})
FORCE = skill(
    "force_quit", "apps", "Force quit a frozen app (unsaved work is lost).", _force,
    examples=["force quit Chrome", "Safari hang ho gaya force quit karo"], params={"name": S}, required=["name"], level="L2", priority=39,
    patterns=[r"force (?:quit|close|band karo|kill) (?P<n>.+)", r"(?P<n>.+?) (?:hang|stuck|frozen)(?: ho gaya| hai)?(?:,)? (?:force quit|force close|kill)(?: karo| kardo)?",
              r"(?P<n>.+?) (?:ko )?force (?:quit|close) (?:karo|kardo|kar do)"],
    parse=lambda m, c: {"name": resolve(m.group("n"))} if resolve(m.group("n")) else None, summary=lambda a: f"Force quit {a.get('name')} (unsaved work is lost)")
