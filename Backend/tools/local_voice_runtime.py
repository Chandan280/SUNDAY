import json
import os
import sys
import warnings
from pathlib import Path
import numpy as np
import soundfile as sf

RUNTIME_DIR = Path(os.environ.get("SUNDAY_VOICE_RUNTIME_DIR", Path(__file__).resolve().parents[1] / ".runtime"))
FASTER_WHISPER_DIR = Path(os.environ.get("SUNDAY_FASTER_WHISPER_DIR", RUNTIME_DIR / "faster-whisper"))
KOKORO_RATE = 24000
DEFAULT_WHISPER_MODEL = os.environ.get("SUNDAY_DEFAULT_WHISPER_MODEL", "small")

_WHISPER_MODELS = {}
_KOKORO_PIPELINE = None
_CURRENT_REQUEST_ID = None

warnings.filterwarnings(
    "ignore",
    message=r"dropout option adds dropout after all but last recurrent layer.*",
    category=UserWarning,
)
warnings.filterwarnings(
    "ignore",
    message=r"`torch\.nn\.utils\.weight_norm` is deprecated.*",
    category=FutureWarning,
)
warnings.filterwarnings(
    "ignore",
    message=r"You are sending unauthenticated requests to the HF Hub\..*",
    category=UserWarning,
)


def load_payload(payload_path: str) -> dict:
    with open(payload_path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def print_json(data: dict):
    payload = dict(data)
    if _CURRENT_REQUEST_ID is not None:
        payload["id"] = _CURRENT_REQUEST_ID
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def get_whisper_model(model_size: str):
    from faster_whisper import WhisperModel

    normalized = model_size or DEFAULT_WHISPER_MODEL
    model = _WHISPER_MODELS.get(normalized)
    if model is None:
        model = WhisperModel(
            normalized,
            device="cpu",
            compute_type="int8",
            download_root=str(FASTER_WHISPER_DIR),
        )
        _WHISPER_MODELS[normalized] = model

    return model


def get_kokoro_pipeline():
    global _KOKORO_PIPELINE

    if _KOKORO_PIPELINE is None:
        from kokoro import KPipeline

        _KOKORO_PIPELINE = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")

    return _KOKORO_PIPELINE


def run_dependencies():
    result = {"success": True, "fasterWhisper": False, "kokoro": False, "piper": False}
    try:
        import faster_whisper  # noqa: F401

        result["fasterWhisper"] = True
    except Exception:
        pass

    try:
        import kokoro  # noqa: F401

        result["kokoro"] = True
    except Exception:
        pass

    try:
        import piper  # noqa: F401

        result["piper"] = True
    except Exception:
        pass

    result["success"] = result["fasterWhisper"] and result["kokoro"]
    print_json(result)


def run_transcribe(payload: dict):
    audio_path = payload["audioPath"]
    model_size = payload.get("modelSize") or "small"
    language = payload.get("language")

    model = get_whisper_model(model_size)
    segments, info = model.transcribe(
        audio_path,
        language=None if language in (None, "", "auto") else language,
        vad_filter=True,
        beam_size=5,
        condition_on_previous_text=False,
    )
    transcription = " ".join(segment.text.strip() for segment in segments).strip()

    print_json(
        {
            "success": True,
            "transcription": transcription,
            "language": getattr(info, "language", language or "auto"),
            "duration": getattr(info, "duration", None),
        }
    )


def run_synthesize(payload: dict):
    text = str(payload.get("text", "")).strip()
    voice = payload.get("voice") or "af_bella"
    speed = float(payload.get("speed") or 1)

    if not text:
        print_json({"success": False, "error": "Text is required."})
        return

    pipeline = get_kokoro_pipeline()
    chunks = []
    for result in pipeline(text, voice=voice, speed=speed):
        audio = result.audio
        if hasattr(audio, "detach"):
            audio = audio.detach().cpu().numpy()
        elif hasattr(audio, "numpy"):
            audio = audio.numpy()
        chunks.append(np.asarray(audio, dtype=np.float32))

    if not chunks:
        print_json({"success": False, "error": "No audio was generated."})
        return

    audio_data = np.concatenate(chunks)
    output_path = RUNTIME_DIR / f"kokoro_{os.getpid()}_{voice}.wav"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(output_path), audio_data, KOKORO_RATE)

    with open(output_path, "rb") as handle:
        audio_base64 = __import__("base64").b64encode(handle.read()).decode("ascii")

    print_json(
        {
            "success": True,
            "voice": voice,
            "sampleRate": KOKORO_RATE,
            "durationSec": float(len(audio_data)) / float(KOKORO_RATE),
            "samples": int(len(audio_data)),
            "mimeType": "audio/wav",
            "audioBase64": audio_base64,
            "audioPath": str(output_path),
        }
    )


def run_warmup(payload: dict):
    components = payload.get("components") or ["kokoro", "fasterWhisper"]
    if not isinstance(components, list):
        components = [components]

    warmed = []
    errors = []

    for component in components:
        try:
            if component == "kokoro":
                get_kokoro_pipeline()
                warmed.append("kokoro")
            elif component == "fasterWhisper":
                model_size = payload.get("modelSize") or DEFAULT_WHISPER_MODEL
                get_whisper_model(model_size)
                warmed.append(f"fasterWhisper:{model_size}")
        except Exception as exc:
            errors.append(f"{component}: {exc}")

    print_json(
        {
            "success": len(errors) == 0,
            "warmed": warmed,
            "errors": errors,
        }
    )


def dispatch_command(command: str, payload: dict):
    if command == "dependencies":
        run_dependencies()
        return None
    if command == "transcribe":
        run_transcribe(payload)
        return None
    if command == "synthesize":
        run_synthesize(payload)
        return None
    if command == "warmup":
        run_warmup(payload)
        return None

    print_json({"success": False, "error": f"Unknown command: {command}"})
    return None


def serve():
    global _CURRENT_REQUEST_ID

    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    FASTER_WHISPER_DIR.mkdir(parents=True, exist_ok=True)

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue

        request_id = None
        try:
            envelope = json.loads(line)
            request_id = envelope.get("id")
            command = envelope.get("command")
            payload = envelope.get("payload") or {}
            _CURRENT_REQUEST_ID = request_id
            dispatch_command(command, payload)
        except Exception as exc:
            response = {"success": False, "error": str(exc)}
            print_json(response)
        finally:
            _CURRENT_REQUEST_ID = None


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "serve":
        serve()
        return

    if len(sys.argv) < 3:
        print_json({"success": False, "error": "Usage: local_voice_runtime.py <command> <payload.json>"})
        return

    command = sys.argv[1]
    payload = load_payload(sys.argv[2])
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    FASTER_WHISPER_DIR.mkdir(parents=True, exist_ok=True)
    dispatch_command(command, payload)


if __name__ == "__main__":
    main()
