"""STT regression: no hallucination loops, no silent failures (silence, noise, real speech)."""
import shutil

import numpy as np
import pytest

from sunday import ears

SR = 16000
rng = np.random.default_rng(3)


def test_rejects_loops_and_phantoms():
    assert ears.rejection_reason("I think it's a very good thing to do. " * 30, 3.0) in ("repetition", "phantom")
    assert ears.rejection_reason("haan haan haan haan haan haan haan", 2.0) == "repetition"
    assert ears.rejection_reason("Thank you for watching!", 1.0) == "phantom"
    assert ears.rejection_reason("you", 1.0) == "phantom"
    assert ears.rejection_reason("a b c d e f g h i j k l m n o p q r s t u v w x y z " * 3, 0.5) == "too_long_for_audio"
    assert ears.rejection_reason("Volume thoda kam karo", 1.5) is None
    assert ears.rejection_reason("kal subah 7 baje gym jaana hai yaad dilana", 2.5) is None


def test_every_reason_has_a_spoken_message():
    for r in ("no_speech", "too_short", "too_quiet", "empty", "phantom", "repetition", "too_long_for_audio", "mic"):
        en, hi = ears.NOT_HEARD[r]
        assert en and hi


def _music(sec):
    import importlib.util, pathlib
    sp = importlib.util.spec_from_file_location("wake_eval", pathlib.Path(__file__).parents[1] / "scripts" / "wake_eval.py")
    m = importlib.util.module_from_spec(sp)
    sp.loader.exec_module(m)
    return m.music(sec).astype(np.float32) * 0.5


def _noises():
    t = np.arange(SR * 3) / SR
    pink = np.cumsum(rng.standard_normal(SR * 3)); pink = pink / np.abs(pink).max() * 0.05
    clicks = np.zeros(SR * 3); clicks[rng.integers(0, SR * 3, 20)] = 0.5
    return {
        "silence": np.zeros(SR * 3),
        "white": 0.02 * rng.standard_normal(SR * 3),
        "pink": pink,
        "hum": 0.05 * np.sin(2 * np.pi * 50 * t) + 0.02 * np.sin(2 * np.pi * 100 * t),
        "fan+clicks": 0.01 * rng.standard_normal(SR * 3) + clicks,
        "music": _music(3),
        "keyboard": np.concatenate([np.zeros(800) if i % 3 else 0.3 * rng.standard_normal(800) for i in range(60)]),
    }


mlx = pytest.importorskip("mlx_whisper")


@pytest.mark.parametrize("name", list(_noises()))
def test_noise_gives_no_transcript(name):
    r = ears.transcribe_array(_noises()[name].astype(np.float32))
    assert r["text"] == "" and r["rejected"], (name, r)


@pytest.mark.skipif(not shutil.which("say"), reason="macOS say")
@pytest.mark.parametrize("voice,text", [("Rishi", "Set a timer for five minutes"), ("Aman", "Volume thoda kam karo"),
                                        ("Lekha", "आज मौसम कैसा है")])
def test_speech_transcribes_without_loops(voice, text):
    from sunday.diag import say_clip
    clip = say_clip(voice, text)
    noisy = np.concatenate([0.004 * rng.standard_normal(SR), clip, 0.004 * rng.standard_normal(SR * 2)]).astype(np.float32)
    r = ears.transcribe_array(noisy)
    assert r["text"] and not r["rejected"], r
    assert ears.rejection_reason(r["text"], r["speech_s"]) is None
    assert len(r["text"]) < 80


def test_not_heard_is_never_silent(monkeypatch):
    from sunday import db, voice_loop
    spoken = []

    class FakeSpeaker:
        def feed(self, t): spoken.append(t)
        def flush(self): pass
        def wait(self, *_): pass

    monkeypatch.setattr(voice_loop, "_new_speaker", lambda: FakeSpeaker())
    voice_loop._handle_utterance(np.zeros(SR * 2, np.float32), 0.0)
    assert spoken and "phir se" in spoken[0].lower() or "again" in spoken[0].lower()
    assert voice_loop.STATE["last"]["rejected"] == "no_speech"
    assert any(e["kind"] == "not_heard" for e in db.q("SELECT kind FROM events"))
