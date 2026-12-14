"""Benchmark candidate local models: latency (first token, tok/s) + quality on Hindi/English/Hinglish
+ tool-calling. Writes JSON for docs/benchmarks.md."""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunday import persona  # noqa: E402
from sunday.skillkit import llm_tools  # noqa: E402

MODELS = sys.argv[1].split(",") if len(sys.argv) > 1 else ["qwen3:8b", "llama3.1:8b", "aya-expanse:8b"]
URL = "http://127.0.0.1:11434/api/chat"
DEVA = re.compile(r"[ऀ-ॿ]")
HINGLISH = re.compile(r"\b(hai|hain|mein|kya|aap|ko|se|ka|ki|ke|nahi|karo|kar|hota|hoti|ek|aur|toh)\b", re.I)

QA = [  # (lang, prompt, check(reply)->bool)
    ("en", "What is the capital of Australia?", lambda r: "canberra" in r.lower()),
    ("en", "What is 15% of 840?", lambda r: "126" in r),
    ("en", "In one sentence, what does a firewall do?", lambda r: len(r) > 20),
    ("hinglish", "Bhai, photosynthesis kya hota hai? ek line mein batao", lambda r: bool(HINGLISH.search(r)) and not DEVA.search(r)),
    ("hinglish", "Mujhe kal exam hai, 2 tips do jaldi", lambda r: bool(HINGLISH.search(r)) and not DEVA.search(r)),
    ("hinglish", "SQL injection kya hai? short mein samjhao", lambda r: bool(HINGLISH.search(r)) and "sql" in r.lower()),
    ("hindi", "भारत की राजधानी क्या है?", lambda r: bool(DEVA.search(r)) and ("दिल्ली" in r or "Delhi" in r)),
    ("hindi", "मुझे एक छोटा सा motivational संदेश दो", lambda r: bool(DEVA.search(r))),
    ("hindi", "पानी का रासायनिक सूत्र क्या है?", lambda r: "H2O" in r.replace("₂", "2").upper() or "H₂O" in r),
]
TOOLQ = [  # prompt -> expected tool
    ("remind me tomorrow at 9 am to submit the lab record", "reminder_create"),
    ("kal subah 9 baje yaad dilana ki lab record submit karna hai", "reminder_create"),
    ("what's the weather like in Dehradun right now?", "weather"),
    ("search the web for the latest iPhone price in India", "web_answer"),
    ("add a meeting with Rahul on 2026-12-16T15:00 to my calendar", "calendar_create"),
    ("Who won yesterday's IPL match?", "web_answer"),
    ("What is 2+2?", None),
    ("Tell me a joke", None),
]


def chat(model, msgs, tools=None, n=200):
    body = {"model": model, "messages": msgs, "stream": True, "keep_alive": -1, "think": False,
            "options": {"temperature": 0.3, "num_ctx": 4096, "num_predict": n}}
    if tools:
        body["tools"] = tools
    t0 = time.perf_counter()
    first, out, calls, st = None, [], [], {}
    with httpx.stream("POST", URL, json=body, timeout=300) as r:
        for line in r.iter_lines():
            e = json.loads(line)
            m = e.get("message") or {}
            if m.get("tool_calls"):
                calls += m["tool_calls"]
                first = first or time.perf_counter()
            if m.get("content"):
                first = first or time.perf_counter()
                out.append(m["content"])
            if e.get("done"):
                st = e
    txt = re.sub(r"<think>.*?</think>", "", "".join(out), flags=re.S).strip()
    tps = (st.get("eval_count", 0) / (st.get("eval_duration", 1) / 1e9)) if st.get("eval_duration") else 0
    return {"text": txt, "first_ms": int(((first or time.perf_counter()) - t0) * 1000), "tps": round(tps, 1), "calls": calls}


def main():
    tools = [s.schema() for s in llm_tools()]
    sysm = {"role": "system", "content": persona.system_prompt("Chandan")}
    res = {}
    for model in MODELS:
        # unload others, load this one
        t0 = time.perf_counter()
        chat(model, [sysm, {"role": "user", "content": "hi"}], tools, n=1)
        load_s = round(time.perf_counter() - t0, 1)
        rows, q_ok = [], 0
        for lang, p, check in QA:
            ctxl = persona.turn_context(persona.detect_language(p), [], None)
            r = chat(model, [sysm, {"role": "user", "content": ctxl + "\n" + p}], tools)
            ok = bool(check(r["text"]))
            q_ok += ok
            rows.append({"lang": lang, "prompt": p, "reply": r["text"][:300], "ok": ok, "first_ms": r["first_ms"], "tps": r["tps"]})
        nt_ok, ntrows = 0, []
        for lang, p, check in QA:  # pure language quality: no tools offered
            ctxl = persona.turn_context(persona.detect_language(p), [], None)
            r = chat(model, [sysm, {"role": "user", "content": ctxl + "\n" + p}], None)
            ok = bool(check(r["text"]))
            nt_ok += ok
            ntrows.append({"lang": lang, "prompt": p, "reply": r["text"][:300], "ok": ok, "first_ms": r["first_ms"], "tps": r["tps"]})
        t_ok, trows = 0, []
        for p, exp in TOOLQ:
            ctxl = persona.turn_context(persona.detect_language(p), [], None)
            r = chat(model, [sysm, {"role": "user", "content": ctxl + "\n" + p}], tools)
            got = r["calls"][0]["function"]["name"] if r["calls"] else None
            ok = got == exp
            t_ok += ok
            trows.append({"prompt": p, "expected": exp, "got": got, "ok": ok})
        firsts = sorted(x["first_ms"] for x in rows)
        res[model] = {"load_s": load_s, "qa_score": f"{q_ok}/{len(QA)}", "qa_notools_score": f"{nt_ok}/{len(QA)}", "tool_score": f"{t_ok}/{len(TOOLQ)}",
                      "first_ms_median": firsts[len(firsts) // 2], "tps_median": sorted(x["tps"] for x in rows)[len(rows) // 2],
                      "qa": rows, "qa_notools": ntrows, "tools": trows}
        print(model, {k: v for k, v in res[model].items() if k not in ("qa", "tools")}, flush=True)
        httpx.post("http://127.0.0.1:11434/api/generate", json={"model": model, "keep_alive": 0}, timeout=60)
    out = Path(__file__).resolve().parents[2] / "docs" / "bench_models.json"
    out.write_text(json.dumps(res, indent=1, ensure_ascii=False))
    print("wrote", out)


if __name__ == "__main__":
    main()
