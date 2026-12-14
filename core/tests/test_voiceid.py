import numpy as np
import pytest

from sunday import config, voiceid


def _tone(f0, seed, secs=2.5):
    """Crude 'voice': harmonic stack with a per-speaker formant tilt + noise."""
    rng = np.random.default_rng(seed)
    t = np.arange(int(16000 * secs)) / 16000
    x = sum((1 / k) * np.sin(2 * np.pi * f0 * k * t * (1 + 0.01 * np.sin(2 * np.pi * 3 * t))) for k in range(1, 12))
    return (0.1 * x + 0.005 * rng.standard_normal(len(t))).astype(np.float32)


def test_fbank_shape():
    f = voiceid.fbank(np.zeros(16000, np.float32) + 1e-3)
    assert f.shape == (98, 80) and np.isfinite(f).all()


def test_gate_off_by_default_and_fails_closed():
    assert voiceid.is_owner(np.zeros(100, np.float32))  # voice ID off → owner
    with pytest.raises(ValueError):
        voiceid.enroll([np.zeros(100, np.float32)])


def test_enroll_and_verify(tmp_path, monkeypatch):
    pytest.importorskip("onnxruntime")
    monkeypatch.setattr(config, "APP_DIR", tmp_path)
    try:
        voiceid.enroll([_tone(120, i) for i in range(3)])
    except Exception as e:  # model download unavailable offline
        pytest.skip(str(e))
    config.save_settings({"voice_id": True})
    try:
        assert voiceid.score(_tone(120, 9)) > voiceid.score(_tone(260, 9))
        assert not voiceid.is_owner(np.zeros(3000, np.float32))  # too short → not verified
    finally:
        config.save_settings({"voice_id": False})


@pytest.mark.asyncio
async def test_unverified_speaker_only_l0(ctx):
    from sunday.engine import run_skill
    from sunday.skillkit import REGISTRY, load_all
    load_all()
    lvl, res, ap, _ = await run_skill(REGISTRY["file_trash"], {"path": "~/x"}, ctx, speaker_ok=False)
    assert ap is None and res is not None and not res.ok
