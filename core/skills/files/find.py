import re
import time
from pathlib import Path

from skills._common import HOME, S, Result, run, skill

KINDS = {"pdf": "com.adobe.pdf", "image": "public.image", "photo": "public.image", "video": "public.movie",
         "doc": "org.openxmlformats.wordprocessingml.document", "word": "org.openxmlformats.wordprocessingml.document",
         "ppt": "org.openxmlformats.presentationml.presentation", "excel": "org.openxmlformats.spreadsheetml.sheet",
         "zip": "public.zip-archive", "screenshot": "public.png"}


def mdfind(query: str = "", kind: str = "", days: int = 0, limit: int = 10) -> list[str]:
    clauses = []
    if query:
        safe = re.sub(r"[\"'\\*]", "", query)[:80]
        clauses.append(f'kMDItemDisplayName == "*{safe}*"cd')
    if kind in KINDS:
        clauses.append(f'kMDItemContentTypeTree == "{KINDS[kind]}"')
    if days:
        clauses.append(f"kMDItemFSContentChangeDate >= $time.today(-{int(days)})")
    if not clauses:
        return []
    p = run(["/usr/bin/mdfind", "-onlyin", str(HOME), " && ".join(clauses)], timeout=10)
    hits = [h for h in p.stdout.splitlines() if "/Library/" not in h and "/." not in h and "/node_modules/" not in h]
    hits.sort(key=lambda h: Path(h).stat().st_mtime if Path(h).exists() else 0, reverse=True)
    return hits[:limit]


def _run(ctx, query: str = "", kind: str = "", days: int = 0) -> Result:
    hits = mdfind(query, kind, days)
    if not hits and query:
        hits = [h for h in run(["/usr/bin/mdfind", "-onlyin", str(HOME), query[:80]], timeout=10).stdout.splitlines()
                if "/Library/" not in h and "/." not in h][:10]
    if not hits:
        return Result(True, ctx.t("No matching files.", "Aisi koi file nahi mili."), data=[])
    ctx.remember("file", hits[0])
    ctx.remember("files", hits)
    short = [h.replace(str(HOME), "~") for h in hits[:5]]
    return Result(True, ctx.t(f"Found {len(hits)}. Top: ", f"{len(hits)} mili. Sabse upar: ") + "; ".join(short), data=hits)


def _parse(m, ctx):
    g = m.groupdict()
    t = m.group(0)
    kind = next((k for k in KINDS if re.search(rf"\b{k}s?\b", t)), "")
    days = 1 if re.search(r"\b(kal|yesterday)\b", t) else 0 if not re.search(r"\b(recent|latest|aaj|today|is hafte|this week)\b", t) else 7
    q = (g.get("q") or "").strip()
    q = re.sub(r"\b(kal|yesterday|wali|wala|ka|ki|ke|recent|latest|the|my|meri|mera|file|files|document|report|kahan hai|where is|where'?s)\b", " ", q)
    q = re.sub(r"\b(pdfs?|images?|photos?|videos?|docs?|word|ppts?|excel|zips?|screenshots?)\b", " ", q)
    q = re.sub(r"\s+", " ", q).strip()
    if "report" in t and q:
        q = q
    if not q and not kind:
        return None
    return {"query": q, "kind": kind, "days": days}


SKILL = skill(
    "file_find", "files", "Find files in the home folder by name, type (pdf/image/video/doc/ppt/zip) or recency.", _run,
    examples=["VulnX ka report kahan hai", "kal wali PDF dikhao", "find resume pdf", "OOAD notes dhundho",
              "where is my labour law notes", "recent screenshots"],
    params={"query": S, "kind": {"type": "string", "enum": [""] + list(KINDS)}, "days": {"type": "integer", "minimum": 0, "maximum": 365}},
    level="L0", priority=45, untrusted_output=False,
    patterns=[r"(?:find|search|locate|dhundho|dhoondho|dhundo|khojo)(?: (?:the|my|meri|mera))? (?P<q>.+?)(?: (?:file|files|document|pdf))?(?: (?:on my mac|mac pe))?",
              r"(?:my|mera|meri) (?P<q>.+?) (?:(?:file|files|document|pdf|report|notes) )?(?:kahan hai|kaha hai|kahaan hai)", r"(?P<q>.+?) (?:file|files|document|pdf|report|notes) (?:kahan hai|kaha hai|kahaan hai)", r"(?P<q>.+?) (?:(?:file|files|document|pdf|report|notes) )?(?:dhundho|dhoondho|dhundo|find karo|dikhao)",
              r"where(?:s| is| are) (?:my |the )?(?P<q>.+?)(?: file| pdf| report)?",
              r"(?P<q>(?:kal|yesterday|recent|latest|aaj ki|today'?s)(?: wali| wala| ki)? (?:pdf|pdfs|screenshots?|images?|photos?|videos?|files?|docs?))(?: dikhao| show| batao)?"],
    parse=_parse)
