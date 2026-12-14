from skills._common import S, Result, skill


def search(query: str, n: int = 5) -> list[dict]:
    try:
        from ddgs import DDGS  # type: ignore
    except ImportError:
        from duckduckgo_search import DDGS  # type: ignore
    with DDGS() as d:
        return list(d.text(query[:200], max_results=n, region="in-en"))


def _run(ctx, query: str) -> Result:
    res = search(query)
    if not res:
        return Result(False, ctx.t("No results found.", "Kuch nahi mila."))
    txt = "\n".join(f"[{i+1}] {r.get('title')}: {r.get('body')} ({r.get('href')})" for i, r in enumerate(res))
    return Result(True, txt, data=res, needs_llm=True)


def _parse(m, ctx):
    q = (m.groupdict().get("q") or "").strip()
    return {"query": q} if len(q) > 1 else None


SKILL = skill(
    "web_answer", "web", "Search the web for LIVE or recent info only: news, scores, prices, events after 2024, or when he says search/google. Never for general knowledge, coding or how-to questions you can answer yourself.", _run,
    examples=["search for India vs Australia score", "google best laptop under 60000", "bitcoin price kya hai",
              "latest cyber security news", "who won the match yesterday", "dollar ka rate kya hai"],
    params={"query": S}, required=["query"], level="L0", priority=30, untrusted_output=True,
    patterns=[r"(?:search(?: the web| online| google)?(?: for)?|google|look up|web search|internet (?:pe|par) (?:dhundho|dhundo|khojo|search karo)|google karo|search karo|find online) (?P<q>.+)",
              r"(?P<q>.+?) (?:search karo|google karo|internet pe dhundho|online dhundho|search kar do)",
              r"(?P<q>(?:latest |aaj ki |today'?s )?(?:news|khabar|headlines)(?: .+)?)",
              r"(?P<q>.+? (?:score|price|rate|stock price|share price))(?: (?:kya hai|batao|kitna hai|now|today))?"],
    parse=_parse)
