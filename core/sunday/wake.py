"""Wake word with openWakeWord (Apache-2.0, ONNX on CPU, ~1-2% of a core).

Model: ~/Library/Application Support/Sunday/models/wake/hey_sunday.onnx if present (train it with
scripts/train_wake.md), otherwise the bundled pretrained "hey jarvis" model.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

from . import config

CHUNK = 1280  # 80 ms at 16 kHz, what openWakeWord expects


def custom_model() -> Path:
    return config.APP_DIR / "models" / "wake" / "hey_sunday.onnx"


class Wake:
    def __init__(self) -> None:
        from openwakeword.model import Model
        p = custom_model()
        if p.exists():
            self.m = Model(wakeword_models=[str(p)], inference_framework="onnx")
            self.phrase = "hey sunday"
        else:
            try:
                self.m = Model(wakeword_models=["hey_jarvis"], inference_framework="onnx")
            except Exception:
                from openwakeword import utils
                utils.download_models(model_names=["hey_jarvis"])
                self.m = Model(wakeword_models=["hey_jarvis"], inference_framework="onnx")
            self.phrase = "hey jarvis"
        self.threshold = float(config.load_settings().get("wake_threshold", 0.5))

    def score(self, chunk: np.ndarray) -> float:
        pcm = (np.clip(chunk, -1, 1) * 32767).astype(np.int16)
        return float(max(self.m.predict(pcm).values()))

    def reset(self) -> None:
        self.m.reset()


def model_info() -> dict:
    return {"phrase": "hey sunday" if custom_model().exists() else "hey jarvis",
            "custom": custom_model().exists()}
