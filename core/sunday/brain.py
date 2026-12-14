"""Local brain: Ollama, streamed, model kept warm (keep_alive=-1)."""
from __future__ import annotations

import json
from typing import Any, AsyncIterator

import httpx

from . import config

_client: httpx.AsyncClient | None = None


def client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(base_url=config.OLLAMA_URL,
                                    timeout=httpx.Timeout(120, connect=3))
    return _client


def _opts() -> dict[str, Any]:
    return {"temperature": 0.6, "num_ctx": 4096, "top_p": 0.9}


async def stream_chat(messages: list[dict[str, Any]], model: str,
                      tools: list[dict[str, Any]] | None = None,
                      max_tokens: int = 400) -> AsyncIterator[dict[str, Any]]:
    """Yields {"token": str} | {"tool_calls": [...]} | {"done": stats}."""
    body: dict[str, Any] = {
        "model": model, "messages": messages, "stream": True, "keep_alive": -1,
        "options": {**_opts(), "num_predict": max_tokens}, "think": False,
    }
    if tools:
        body["tools"] = tools
    async with client().stream("POST", "/api/chat", json=body) as r:
        if r.status_code != 200:
            txt = (await r.aread()).decode(errors="ignore")[:300]
            raise RuntimeError(f"ollama {r.status_code}: {txt}")
        async for line in r.aiter_lines():
            if not line:
                continue
            ev = json.loads(line)
            msg = ev.get("message") or {}
            if msg.get("tool_calls"):
                yield {"tool_calls": msg["tool_calls"]}
            c = msg.get("content")
            if c:
                yield {"token": c}
            if ev.get("done"):
                yield {"done": {k: ev.get(k) for k in (
                    "total_duration", "load_duration", "prompt_eval_count",
                    "prompt_eval_duration", "eval_count", "eval_duration")}}


async def complete(prompt: str, model: str, system: str | None = None,
                   max_tokens: int = 300) -> str:
    msgs = ([{"role": "system", "content": system}] if system else []) + [
        {"role": "user", "content": prompt}]
    out = []
    async for ev in stream_chat(msgs, model, max_tokens=max_tokens):
        if "token" in ev:
            out.append(ev["token"])
    return "".join(out).strip()


_status_cache: dict[str, tuple[float, dict[str, Any]]] = {}


async def status(model: str) -> dict[str, Any]:
    """Cached 60 s: the app polls /v1/status often; Ollama shouldn't be hit every few seconds."""
    import time
    hit = _status_cache.get(model)
    if hit and time.time() - hit[0] < 60 and hit[1].get("up"):
        return hit[1]
    r = await _status(model)
    _status_cache[model] = (time.time(), r)
    return r


async def _status(model: str) -> dict[str, Any]:
    try:
        r = await client().get("/api/ps", timeout=2)
        loaded = [m["name"] for m in r.json().get("models", [])]
        tags = await client().get("/api/tags", timeout=2)
        have = [m["name"] for m in tags.json().get("models", [])]
        return {"up": True, "model": model, "installed": model in have or f"{model}:latest" in have,
                "loaded": any(m.startswith(model) for m in loaded), "models": have}
    except Exception as e:
        return {"up": False, "model": model, "error": type(e).__name__}


async def warm(model: str) -> None:
    """Load the model and keep it resident forever."""
    try:
        await client().post("/api/generate", json={"model": model, "keep_alive": -1, "prompt": ""},
                            timeout=120)
    except Exception:
        pass
