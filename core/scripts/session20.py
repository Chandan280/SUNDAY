"""Typed 20-turn session: first-token time per turn must stay ≤1 s (KV cache reuse)."""
import json, statistics, sys, time
from pathlib import Path
import httpx
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunday import config
H = {"authorization": "Bearer " + config.TOKEN_PATH.read_text().strip()}
Q = ["what is DNS", "and how is it different from DHCP?", "explain TCP handshake in one line", "kitne baje hain",
     "bhai recursion kya hota hai", "example do python mein, short", "what's the capital of Australia", "why not Sydney?",
     "battery kitni hai", "suggest a good name for a cat", "aur ek do", "what is 17 times 23", "ok thanks",
     "OOP ke 4 pillars batao", "inheritance ka ek line example", "who wrote Godan", "uska main character kaun hai",
     "what's the weather today", "give me a one line motivation", "theek hai, bye"]
sess = f"s20-{int(time.time())}"
rows = []
for i, q in enumerate(Q, 1):
    r = httpx.post(f"http://{config.HOST}:{config.PORT}/v1/ask", headers=H, timeout=120,
                   json={"text": q, "session": sess, "origin": "app"}).json()
    rows.append((r["route"], r["first_token_ms"]))
    print(f"{i:2} {r['route']:6} first {r['first_token_ms']:5} ms  {q[:30]:30} → {r['text'][:60]!r}")
llm = [ft for rt, ft in rows if rt == "llm"]
print(f"\nLLM turns {len(llm)}: median {statistics.median(llm):.0f} ms, max {max(llm)} ms; all ≤1000: {all(x <= 1000 for x in llm)}")
