"""Contacts lookup via JXA (name → phones/emails). Needs Contacts permission on first use."""
from __future__ import annotations

import json
import re

from skills._common import jxa

_JS = r'''
function run(argv) {
  const q = argv[0].toLowerCase();
  const app = Application("Contacts");
  const out = [];
  const people = app.people.whose({_or: [{name: {_contains: argv[0]}}, {nickname: {_contains: argv[0]}}]})();
  for (const p of people.slice(0, 5)) {
    out.push({name: p.name(), phones: p.phones().map(x => x.value()), emails: p.emails().map(x => x.value())});
  }
  return JSON.stringify(out);
}'''

ALIASES = {"mom": ["mom", "mummy", "maa", "mother"], "dad": ["dad", "papa", "father"]}


def is_handle(s: str) -> bool:
    return bool(re.fullmatch(r"\+?[\d\s\-]{7,16}", s.strip()) or re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", s.strip(), re.I))


def lookup(name: str) -> list[dict]:
    name = name.strip()
    if not name or is_handle(name):
        return []
    tries = [name] + next((v for k, v in ALIASES.items() if name.lower() in v), [])
    for t in dict.fromkeys(tries):
        try:
            res = json.loads(jxa(_JS, t, timeout=20) or "[]")
        except Exception:
            res = []
        if res:
            return res
    return []


def resolve(name: str, kind: str) -> tuple[str | None, str]:
    """Return (handle, display) for kind 'phone' or 'email', or (None, reason)."""
    if is_handle(name):
        return name.strip(), name.strip()
    people = lookup(name)
    if not people:
        return None, f"I couldn't find {name} in Contacts."
    if len(people) > 1 and not any(p["name"].lower() == name.lower() for p in people):
        return None, "Which one: " + ", ".join(p["name"] for p in people[:4]) + "?"
    p = next((p for p in people if p["name"].lower() == name.lower()), people[0])
    vals = p["phones"] if kind == "phone" else p["emails"]
    if not vals:
        return None, f"{p['name']} has no {kind} in Contacts."
    return vals[0], p["name"]


def digits(phone: str) -> str:
    d = re.sub(r"\D", "", phone)
    return "91" + d if len(d) == 10 else d  # Indian mobile without country code
