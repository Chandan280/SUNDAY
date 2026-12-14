"""End-to-end: send text through core over HTTP, check the streamed reply and latency.
Usage: core/.venv/bin/python core/scripts/e2e.py [--json out.json]"""
from __future__ import annotations

import json
import statistics
import sys
import time
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunday import config  # noqa: E402

CASES = [  # (text, expect_route, must_contain_any)
    ("kitne baje hain", "fast", [":"]),
    ("volume 30", "fast", ["30"]),
    ("battery kitni hai", "fast", ["%"]),
    ("5 min ka timer lagao", "fast", ["5 min"]),
    ("timer cancel karo", "fast", ["ancel", "timer"]),
    ("hi", "fast", ["Chandan"]),
    ("what is 12 times 12?", "llm", ["144"]),
    ("capital of Japan?", "llm", ["Tokyo"]),
    ("Python mein list reverse kaise karte hain? ek line", "llm", ["reverse", "[::-1]"]),
    ("tell me a one line joke", "llm", [""]),
    ("pay 100 to Rahul on UPI", "fast", ["never"]),
    ("Sunday ruko", "stop", ["top", "uk"]),
]


def run_one(c: httpx.Client, text: str) -> dict:
    t0 = time.perf_counter()
    first = None
    out, done, meta = [], {}, {}
    with c.stream("POST", "/v1/chat", json={"text": text, "session": "e2e"}) as r:
        r.raise_for_status()
        for line in r.iter_lines():
            if not line.startswith("data: "):
                continue
            ev = json.loads(line[6:])
            if ev["type"] == "token":
                if first is None:
                    first = time.perf_counter()
                out.append(ev["text"])
            elif ev["type"] == "done":
                done = ev
            elif ev["type"] == "meta":
                meta.update(ev)
    end = time.perf_counter()
    return {"text": "".join(out), "client_first_ms": int(((first or end) - t0) * 1000),
            "client_total_ms": int((end - t0) * 1000), "route": done.get("route"), "source": done.get("source")}


def main() -> int:
    tok = config.TOKEN_PATH.read_text().strip()
    c = httpx.Client(base_url=f"http://{config.HOST}:{config.PORT}", headers={"Authorization": f"Bearer {tok}"}, timeout=120)
    run_one(c, "hi")  # warm
    fails, rows = 0, []
    for text, route, needles in CASES:
        r = run_one(c, text)
        ok = r["route"] == route and any(n.lower() in r["text"].lower() for n in needles) and r["text"].strip()
        fails += 0 if ok else 1
        rows.append({"input": text, **r, "ok": bool(ok)})
        print(f"{'✓' if ok else '✗'} {r['client_first_ms']:>5} ms first / {r['client_total_ms']:>5} ms total  [{r['route']}] {text!r} → {r['text'][:80]!r}")
    for route in ("fast", "llm"):
        ft = [r["client_first_ms"] for r in rows if r["route"] == route]
        if ft:
            print(f"{route}: first-token median {statistics.median(ft)} ms, max {max(ft)} ms (n={len(ft)})")
    if "--json" in sys.argv:
        Path(sys.argv[sys.argv.index("--json") + 1]).write_text(json.dumps(rows, indent=1, ensure_ascii=False))
    print(f"\n{len(CASES) - fails}/{len(CASES)} passed")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
