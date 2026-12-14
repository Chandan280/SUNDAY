from skills._common import osa, run
from sunday import learning


def running(app: str) -> bool:
    return run(["/usr/bin/pgrep", "-x", app]).returncode == 0


def current_player() -> str:
    """Spotify if running, else the learned preference, else Music."""
    if running("Spotify"):
        return "Spotify"
    return learning.pref("player", "Music") or "Music"


def safari_youtube(js: str) -> bool:
    """Run JS in the first Safari tab showing YouTube. Needs Safari → Develop → Allow JavaScript from Apple Events."""
    try:
        r = osa('''on run argv
tell application "Safari"
  repeat with w in windows
    repeat with t in tabs of w
      if URL of t contains "youtube.com/watch" then
        return do JavaScript (item 1 of argv) in t
      end if
    end repeat
  end repeat
end tell
return "none"
end run''', js, timeout=8)
        return r != "none"
    except Exception:
        return False
