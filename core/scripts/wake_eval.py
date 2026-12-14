"""Wake-word evaluation (offline, faster than real time, same Wake class as the live loop).

Hit rate: N clips of the wake phrase in different macOS voices/speeds, each embedded in 1 s of
light noise. False triggers: ~1 hour of non-wake audio (synthetic music + long `say` speech in
English/Hindi), reported per hour. Synthetic audio only: re-run with real recordings for truth.
"""
import subprocess, sys, tempfile
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunday.diag import say_clip
from sunday.wake import Wake, CHUNK

SR = 16000
rng = np.random.default_rng(7)


def scan(w: Wake, audio: np.ndarray, cooldown_s: float = 2.0) -> list[float]:
    w.reset()
    hits, last = [], -99.0
    for i in range(0, len(audio) - CHUNK + 1, CHUNK):
        if w.score(audio[i:i + CHUNK]) >= w.threshold and i / SR - last > cooldown_s:
            hits.append(i / SR)
            last = i / SR
    return hits


def music(seconds: float) -> np.ndarray:
    """Procedural pop-ish music: chord pads, bass, hi-hat/kick, a wandering lead."""
    t = np.arange(int(SR * seconds)) / SR
    out = np.zeros_like(t)
    chords = [[220, 277, 330], [196, 247, 294], [175, 220, 262], [165, 208, 247]]
    beat = 0.5
    for k, c in enumerate(chords * int(seconds / (4 * 2) + 1)):
        s, e = int(k * 2 * SR), int((k + 1) * 2 * SR)
        if s >= len(t):
            break
        tt = t[s:e]
        out[s:e] += sum(0.08 * np.sin(2 * np.pi * f * tt) for f in c) + 0.12 * np.sin(2 * np.pi * c[0] / 2 * tt)
    for b in np.arange(0, seconds, beat):
        i = int(b * SR)
        n = min(2000, len(t) - i)
        if n > 0:
            out[i:i + n] += 0.3 * np.sin(2 * np.pi * 60 * t[:n]) * np.exp(-t[:n] * 30)
            out[i + 4000:i + 4000 + 500] += 0.05 * rng.standard_normal(len(out[i + 4000:i + 4000 + 500]))
    lead = 440 * 2 ** (np.cumsum(rng.integers(-2, 3, len(t) // 4000 + 1)) % 12 / 12)
    out += 0.06 * np.sin(2 * np.pi * np.repeat(lead, 4000)[: len(t)] * t)
    return (out / max(1e-6, np.abs(out).max()) * 0.5).astype(np.float32)


def main() -> None:
    w = Wake()
    phrase = "Hey Jarvis" if w.phrase == "hey jarvis" else "Hey Sunday"
    voices = [("Daniel", 0), ("Rishi", 0), ("Aman", 0), ("Samantha", 0), ("Alex", 0), ("Karen", 0), ("Moira", 0),
              ("Tessa", 0), ("Fred", 0), ("Daniel", 150), ("Rishi", 220), ("Aman", 160), ("Samantha", 230),
              ("Alex", 150), ("Karen", 220), ("Tara", 0), ("Tara", 200), ("Daniel", 230), ("Rishi", 140), ("Moira", 200)]
    hits = 0
    for v, rate in voices:
        try:
            c = say_clip(v, phrase, rate)
        except Exception:
            c = say_clip("Daniel", phrase, rate)
        a = np.concatenate([0.003 * rng.standard_normal(SR).astype(np.float32), c, 0.003 * rng.standard_normal(SR).astype(np.float32)])
        ok = bool(scan(w, a))
        hits += ok
        print(f"  {'✓' if ok else '✗'} {v:9} rate {rate or 'default'}")
    print(f"HIT RATE {hits}/{len(voices)} = {100 * hits / len(voices):.0f}%  (phrase '{phrase}', threshold {w.threshold})")
    # false triggers
    text = ("Today we are going to talk about the history of computers, the internet, and how music changed. "
            "Aaj hum baat karenge ki kaise technology ne hamari zindagi badal di. Sunday ko market band rehta hai. ") * 6
    speech = np.concatenate([say_clip(v, text) for v in ("Rishi", "Samantha", "Daniel")])
    hindi = say_clip("Lekha", "आज हम बात करेंगे कि कैसे तकनीक ने हमारी ज़िंदगी बदल दी। रविवार को बाज़ार बंद रहता है। " * 10)
    bg = np.concatenate([music(1800), speech, hindi])
    hrs = len(bg) / SR / 3600
    fa = scan(w, bg)
    sp_mix = music(len(speech) / SR)[: len(speech)] * 0.6 + speech[: len(speech)]
    fa2 = scan(w, sp_mix)
    print(f"FALSE TRIGGERS {len(fa)} in {hrs * 60:.0f} min of music+speech = {len(fa) / hrs:.1f}/hour;"
          f" {len(fa2)} in {len(sp_mix) / SR / 60:.0f} min of speech over music")


if __name__ == "__main__":
    main()
