"""Voice ID: is this Chandan speaking? Local speaker verification, free.

Model: WeSpeaker ResNet34 (VoxCeleb, Apache-2.0), ONNX, 26 MB, run with onnxruntime on CPU (~30 ms).
The voiceprint is a mean of 256-d embeddings, kept only in App Support (chmod 600), never in git or logs.
When enabled, a voice command whose speaker doesn't match may only do L0 things (see engine.run_skill).
"""
from __future__ import annotations

import os
import threading

import numpy as np

from . import config

REPO, FILE = "Wespeaker/wespeaker-voxceleb-resnet34-LM", "voxceleb_resnet34_LM.onnx"
SR = 16000
_sess = None
_lock = threading.Lock()


def print_path():
    return config.APP_DIR / "voiceprint.npy"


def _session():
    global _sess
    with _lock:
        if _sess is None:
            import onnxruntime as ort
            from huggingface_hub import hf_hub_download
            _sess = ort.InferenceSession(hf_hub_download(REPO, FILE), providers=["CPUExecutionProvider"])
    return _sess


def _mel_bank(n_mels=80, n_fft=512, lo=20.0, hi=8000.0):
    mel = lambda f: 1127.0 * np.log(1 + f / 700.0)
    pts = np.linspace(mel(lo), mel(hi), n_mels + 2)
    fft_mel = mel(np.arange(n_fft // 2 + 1) * SR / n_fft)
    bank = np.zeros((n_mels, n_fft // 2 + 1), np.float32)
    for m in range(n_mels):
        l, c, r = pts[m], pts[m + 1], pts[m + 2]
        up = (fft_mel - l) / (c - l)
        down = (r - fft_mel) / (r - c)
        bank[m] = np.maximum(0, np.minimum(up, down))
    return bank


_BANK = _mel_bank()


def fbank(audio: np.ndarray) -> np.ndarray:
    """Kaldi-style 80-dim log-mel fbank (25 ms / 10 ms, povey window, pre-emphasis), mean-normalized."""
    x = audio.astype(np.float32) * 32768.0
    flen, shift = 400, 160
    n = 1 + max(0, (len(x) - flen) // shift)
    idx = np.arange(flen)[None, :] + shift * np.arange(n)[:, None]
    fr = x[idx]
    fr = fr - fr.mean(axis=1, keepdims=True)
    fr = np.concatenate([fr[:, :1], fr[:, 1:] - 0.97 * fr[:, :-1]], axis=1)
    fr = fr * (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(flen) / (flen - 1))) ** 0.85
    spec = np.abs(np.fft.rfft(fr, n=512)) ** 2
    feats = np.log(np.maximum(spec @ _BANK.T, 1.1920929e-07))
    return (feats - feats.mean(axis=0, keepdims=True)).astype(np.float32)


def embed(audio: np.ndarray) -> np.ndarray:
    f = fbank(audio)
    e = _session().run(None, {"feats": f[None]})[0][0]
    return e / (np.linalg.norm(e) + 1e-9)


def enrolled() -> bool:
    return print_path().exists()


def enroll(clips: list[np.ndarray]) -> int:
    """Save a voiceprint from ≥3 clips of ≥1.5 s each. Returns clips used."""
    good = [c for c in clips if c is not None and len(c) >= SR * 1.5]
    if len(good) < 3:
        raise ValueError("need 3 clips of at least 1.5 s")
    v = np.mean([embed(c) for c in good], axis=0)
    p = print_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    np.save(p, v / np.linalg.norm(v))
    os.chmod(p, 0o600)
    return len(good)


def forget() -> None:
    print_path().unlink(missing_ok=True)


def score(audio: np.ndarray) -> float | None:
    if not enrolled() or len(audio) < SR * 0.6:
        return None
    return float(np.dot(np.load(print_path()), embed(audio)))


def is_owner(audio: np.ndarray) -> bool:
    """True unless voice ID is on, enrolled, and the voice clearly isn't his. Fails open only when
    voice ID is off; when on, a too-short clip counts as not-verified (L0 only)."""
    s = config.load_settings()
    if not s.get("voice_id") or not enrolled():
        return True
    sc = score(audio)
    return sc is not None and sc >= float(s.get("voice_id_threshold", 0.5))
