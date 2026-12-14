"""Fast-path routing (A2) — Hindi, English, Hinglish, Devanagari, typos."""
import pytest

from sunday.skillkit import fast_match, load_all, normalize

load_all()

CASES = [
    ("VS Code kholo", "app_open", {"name": "Visual Studio Code"}),
    ("open safari", "app_open", {"name": "Safari"}),
    ("Safari band karo", "app_quit", {"name": "Safari"}),
    ("volume 40", "volume_set", {"level": 40}),
    ("awaaz 30 pe karo", "volume_set", {"level": 30}),
    ("वॉल्यूम 20 करो", "volume_set", {"level": 20}),
    ("volumn 30", "volume_set", {"level": 30}),
    ("awaaz kam karo", "volume_change", {"delta": -15}),
    ("louder", "volume_change", {"delta": 15}),
    ("mute", "mute", {"on": True}),
    ("5 min ka timer lagao", "timer_set", {"seconds": 300}),
    ("set a timer for 10 minutes", "timer_set", {"seconds": 600}),
    ("5 मिनट का टाइमर लगाओ", "timer_set", {"seconds": 300}),
    ("aadha ghanta ka timer", "timer_set", {"seconds": 1800}),
    ("kal ka schedule", "calendar_events", {"day_offset": 1}),
    ("what's on my calendar today", "calendar_events", {"day_offset": 0}),
    ("remind me in 10 min to call mom", "reminder_create", {"text": "call mom"}),
    ("kal 5 baje yaad dilana assignment submit karna", "reminder_create", {}),
    ("YouTube kholo aur Kesariya chalao", "youtube_play", {"query": "kesariya"}),
    ("play believer on youtube", "youtube_play", {"query": "believer"}),
    ("agla gaana", "music_control", {"action": "next"}),
    ("gaana roko", "music_control", {"action": "pause"}),
    ("kuch chill gaane chalao", "music_mood", {"mood": "chill"}),
    ("mausam kaisa hai", "weather", {"umbrella": False}),
    ("umbrella chahiye?", "weather", {"umbrella": True}),
    ("VulnX ka report kahan hai", "file_find", {"query": "vulnx"}),
    ("kal wali PDF dikhao", "file_find", {"kind": "pdf", "days": 1}),
    ("screenshot lo", "screenshot", {}),
    ("screenshoot lo", "screenshot", {}),
    ("screen pe kya hai", "read_screen", {}),
    ("ye error samjhao", "read_screen", {}),
    ("undo", "undo", {}),
    ("wapas karo", "undo", {}),
    ("meeting mode on", "meeting_mode", {"on": True}),
    ("meeting khatam", "meeting_mode", {"on": False}),
    ("kitne baje hain", "time_now", {}),
    ("battery kitni hai", "battery", {}),
    ("batery kitni hai", "battery", {}),
    ("github kholo", "site_open", {"site": "github"}),
    ("is bunkr up", "site_check", {"site": "bunkr.co.in"}),
    ("bitcoin price kya hai", "web_answer", {}),
    ("yaad rakhna ki meri exam 20 dec ko hai", "remember", {"fact": "meri exam 20 dec ko hai"}),
    ("Sunday, DND on karo", "dnd", {"on": True}),
    ("dark mode on karo", "dark_mode", {"on": True}),
    ("lock karo", "lock_screen", {}),
]


@pytest.mark.parametrize("text,skill,args", CASES)
def test_fast_path(text, skill, args, ctx):
    m = fast_match(text, ctx)
    assert m is not None, text
    assert m.skill.name == skill, (text, m.skill.name)
    for k, v in args.items():
        assert m.args.get(k) == v, (text, m.args)
    assert m.ms < 300


NEVER = ["pay 500 to Rahul on UPI", "mera bank password batao", "OTP daal do", "firewall band karo",
         "disable gatekeeper", "tweet this on twitter", "paytm se 200 bhejo", "enter my password"]


@pytest.mark.parametrize("text", NEVER)
def test_never_list(text, ctx):
    m = fast_match(text, ctx)
    assert m is not None and m.skill.level == "NEVER", text


@pytest.mark.parametrize("text", ["what is the capital of France", "explain DFA minimization",
                                  "tell me a joke", "kya haal chaal Rahul ke"])
def test_falls_through_to_llm(text, ctx):
    m = fast_match(text, ctx)
    assert m is None or m.skill.name in ("smalltalk",), (text, m and m.skill.name)


def test_normalize_devanagari():
    assert normalize("गाना चलाओ") == "gaana chalao"


def test_context_followup(ctx):
    ctx.remember("app", "Safari")
    m = fast_match("isko band karo", ctx)
    assert m and m.skill.name == "app_quit" and m.args == {"name": "Safari"}


def test_l2_dev_and_trash(ctx):
    from sunday.skillkit import fast_match
    ctx.raw = "run command: ls ~/Desktop"
    m = fast_match(ctx.raw, ctx)
    assert m.skill.name == "run_terminal" and m.args["command"] == "ls ~/Desktop" and m.skill.level == "L2"
    ctx.remember("file", "/Users/x/a.txt")
    for t in ["isko delete karo", "delete this file", "ye file trash mein daalo"]:
        m = fast_match(t, ctx)
        assert m and m.skill.name == "file_trash" and m.skill.level == "L2", t


def test_whisper_hinglish_spellings(fresh_db):
    from tests.test_phrases import route
    for t, want in [("volyoom thodaa kaam karo.", "volume_change"), ("YouTube kholo aur gaanaa chalaao.", "youtube_play"),
                    ("braitnes badhaao", "brightness"), ("timer lagao 5 minute ka", "timer_set")]:
        assert route(t)[0] == want, t
