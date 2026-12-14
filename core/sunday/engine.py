"""The request pipeline. One function, `handle()`, used by the API, Telegram, voice and scheduler.

Order (cheapest first — speed is a feature):
  0. kill switch ("stop", "ruko")            — instant
  1. correction detection (learning loop)
  2. routine definition / routine trigger
  3. learned fast path (exact utterances learned from past LLM routes)
  4. fast path (skill patterns, <300 ms, no LLM)
  5. Claude (explicit, brain=claude, or auto + hard question + Pro available)
  6. local LLM with top-K skills as tools, streamed

Every skill call passes the approval gate in approvals.decide_level().
Yields events: meta, token, action, approval, done.
"""
from __future__ import annotations

import asyncio
import logging
import json
import re
import time
from typing import Any, AsyncIterator

from . import approvals, brain, claude_bridge, config, control, db, learning, memory, persona, routines
from .context import Ctx
from .guard import Turn, wrap
from .secrets import redact
from .skillkit import REGISTRY, Result, Skill, fast_match, llm_tools, load_all, tool_schemas

log = logging.getLogger("sunday")

_STOP = re.compile(r"^\s*(?:hey\s+)?(?:sunday[,\s]*)?(?:stop|ruko|ruk jao|ruk ja|bas|bas karo|chup|cancel|"
                   r"cancel all|abort|रुको|बस|रुक जाओ)\s*(?:sunday)?[.!]*\s*$", re.I)
_THINK = re.compile(r"<think>.*?</think>\s*", re.S)


def _ev(type_: str, **kw: Any) -> dict[str, Any]:
    return {"type": type_, **kw}


class _Stream:
    """Collects reply text + timing while yielding."""

    def __init__(self) -> None:
        self.t0 = time.perf_counter()
        self.first: float | None = None
        self.parts: list[str] = []

    blocked = False

    def tok(self, s: str) -> dict[str, Any]:
        # never show the untrusted-data wrapper (or a fake tool call) as the reply
        if self.blocked or ("".join(self.parts) + s).lstrip().startswith(("<<", "<tool", "{\"name\"")):
            self.blocked = True
            return _ev("meta", suppressed=True)
        if self.first is None:
            self.first = time.perf_counter()
        self.parts.append(s)
        return _ev("token", text=s)

    @property
    def text(self) -> str:
        return "".join(self.parts).strip()

    def done(self, source: str, route: str, **kw: Any) -> dict[str, Any]:
        now = time.perf_counter()
        ft = int(((self.first or now) - self.t0) * 1000)
        return _ev("done", source=source, route=route, first_token_ms=ft,
                   total_ms=int((now - self.t0) * 1000), **kw)


_LIVE = re.compile(r"\b(search|google|look ?up|online|internet|web|news|khabar|headlines?|score|match|price|rate|"
                   r"stock|share|today|aaj|abhi|latest|recent|current|live|now|kal|yesterday|tomorrow|weather|"
                   r"mausam|who won|kaun jeeta|release|launch|20[2-9][0-9]|election|result)\b", re.I)


async def run_skill(s: Skill, args: dict[str, Any], ctx: Ctx, speaker_ok: bool = True,
                    via: str = "fast") -> tuple[str, Result | None, dict[str, Any] | None, int]:
    """Gate + run. Returns (level, result|None, approval|None, action_id)."""
    level, reason = approvals.decide_level(s, args, ctx.turn)
    if level == "NEVER":
        res = s.run(ctx, **args) if s.level == "NEVER" else Result(False, ctx.t(
            "I won't do that one, Chandan — it's on my never-list.",
            "Ye main nahi karunga, Chandan — ye meri never-list mein hai."))
        approvals.log_action(s.name, args, Result(False, "refused"), ctx.turn.origin, "NEVER")
        return "NEVER", res, None, 0
    if not speaker_ok and level != "L0":
        return level, Result(False, ctx.t("I only take that from Chandan's voice.",
                                          "Ye sirf Chandan ki awaaz se karunga.")), None, 0
    if level == "L2":
        ap = approvals.request(s.name, args, reason, ctx)
        return "L2", None, ap, 0
    aid, res = await asyncio.to_thread(approvals.execute, s.name, args, ctx, level)
    if res.ok:
        learning.note_success(ctx.raw, s.name, args, via)
        ctx.remember("last_action", {"skill": s.name, "args": args, "ts": time.time(), "text": ctx.raw})
    return level, res, None, aid


def _approval_text(ctx: Ctx, ap: dict[str, Any]) -> str:
    return ctx.t(f"Need your OK first: {ap['summary']}", f"Pehle aapka OK chahiye: {ap['summary']}")


async def _phrase_with_llm(ctx: Ctx, question: str, raw: str, source: str, st: _Stream,
                           model: str, voice: bool) -> AsyncIterator[dict[str, Any]]:
    """Untrusted/raw material → brain writes the answer. Data is wrapped, never instructions."""
    ctx.turn.taint(source)
    msgs = [{"role": "system", "content": persona.system_prompt("Chandan", voice)},
            {"role": "user", "content": f"{persona.turn_context(ctx.lang, [], None, voice=voice)}\n{question}\n\n{wrap(source, raw)}"}]
    # same tools as every other turn (cache prefix); any tool call here is ignored
    async for ev in _stream_tokens(msgs, model, st, tools=tool_schemas(), max_tokens=90 if voice else 350):
        yield ev


async def _stream_tokens(msgs: list[dict[str, Any]], model: str, st: _Stream,
                         tools: list[dict[str, Any]] | None, max_tokens: int = 400,
                         calls_out: list | None = None,
                         stats_out: list | None = None) -> AsyncIterator[dict[str, Any]]:
    gen = control.generation()
    in_think = False
    async for ev in brain.stream_chat(msgs, model, tools=tools, max_tokens=max_tokens):
        if control.generation() != gen:
            return
        if "done" in ev and stats_out is not None:
            stats_out.append(ev["done"])
        if "tool_calls" in ev and calls_out is not None:
            calls_out.extend(ev["tool_calls"])
        tok = ev.get("token")
        if tok:
            # strip any <think> blocks some models still emit
            if "<think>" in tok:
                in_think = True
                tok = tok.split("<think>")[0]
            if in_think:
                if "</think>" in tok:
                    in_think = False
                    tok = tok.split("</think>", 1)[1]
                else:
                    continue
            if tok and not (not st.parts and not tok.strip()):
                yield st.tok(tok.lstrip() if not st.parts else tok)


async def handle(text: str, *, session: str = "default", origin: str = "local",
                 brain_mode: str | None = None, voice: bool = False, speaker_ok: bool = True,
                 untrusted: list[tuple[str, str]] | None = None) -> AsyncIterator[dict[str, Any]]:
    load_all()
    text = (text or "").strip()[:4000]
    st = _Stream()
    lang = persona.detect_language(text)
    ctx = Ctx(Turn(origin=origin), session=session, lang=lang, raw=text)
    settings = config.load_settings()
    mode = brain_mode or settings["brain_mode"]
    if settings.get("meeting_mode"):
        voice = False

    # attachments / forwards / files: DATA, wrapped, and they taint the turn (A4)
    data_blocks = [ctx.turn.ingest(src, body) for src, body in (untrusted or [])]

    if not text and not data_blocks:
        yield st.tok(ctx.t("I didn't catch that.", "Samajh nahi aaya."))
        yield st.done("Local", "empty")
        return

    # 0. kill switch
    if _STOP.match(text):
        r = control.stop_all(by=origin)
        yield _ev("meta", route="stop", brain="Local")
        yield st.tok(ctx.t("Stopped.", "Ruk gaya.") + (f" ({r['approvals']} pending cancelled)" if r["approvals"] else ""))
        yield st.done("Local", "stop")
        return

    memory.log_message(session, "user", text, origin)

    # 1. corrections (learning loop)
    is_corr, rest = learning.is_correction(text) if not data_blocks else (False, "")
    last = ctx.recall("last_action")
    if is_corr and last and time.time() - last["ts"] < learning.CORRECTION_WINDOW:
        right = fast_match(rest, ctx) if rest else None
        learning.record_correction(last["text"], last["skill"], right.skill.name if right else None)
        if right is None:
            yield _ev("meta", route="correction", brain="Local")
            yield st.tok(ctx.t("Got it — what did you mean instead?", "Theek hai — phir kya chahiye tha?"))
            yield st.done("Local", "correction")
            memory.log_message(session, "assistant", st.text, "Local")
            return
        text, ctx.raw = rest, last["text"]

    if not data_blocks:
        # 2. routines
        d = routines.parse_definition(text)
        if d:
            name, steps, failed = d
            yield _ev("meta", route="routine_define", brain="Local")
            if failed or not steps:
                yield st.tok(ctx.t(f"I couldn't understand: {', '.join(failed) or 'the steps'}. Say each step simply?",
                                   f"Ye steps samajh nahi aaye: {', '.join(failed) or 'steps'}. Thoda simple bolo?"))
            else:
                routines.save(name, steps)
                names = ", ".join(REGISTRY[s['skill']].describe(s['args']) for s in steps)
                yield st.tok(ctx.t(f"Saved routine “{name}”: {names}.", f"Routine “{name}” save ho gaya: {names}."))
            yield st.done("Local", "routine_define")
            memory.log_message(session, "assistant", st.text, "Local")
            return
        rt = routines.find(text)
        if rt:
            yield _ev("meta", route="routine", brain="Local", routine=rt["name"])
            async for ev in _run_steps(rt["steps"], ctx, st, speaker_ok):
                yield ev
            yield st.done("Local", "routine")
            memory.log_message(session, "assistant", st.text, "Local")
            return

        # 3 + 4. learned + fast path
        hit = None
        lm = learning.learned_match(text)
        if lm and lm[0] in REGISTRY:
            from .skillkit import Match
            hit = Match(REGISTRY[lm[0]], lm[1], text, 0.0)
        if hit is None:
            hit = fast_match(text, ctx)
        if hit is not None:
            if is_corr:
                learning.record_correction(ctx.raw, last["skill"] if last else None, hit.skill.name)
            yield _ev("meta", route="fast", brain="Local", skill=hit.skill.name, match_ms=round(hit.ms, 2))
            async for ev in _do_skill(hit.skill, hit.args, ctx, st, speaker_ok, voice, via="fast"):
                yield ev
            yield st.done("Local", "fast", skill=hit.skill.name)
            memory.log_message(session, "assistant", st.text, "Local")
            _conv_note(session, text, st.text)
            return

    # 5. Claude
    want_claude = mode == "claude" or (mode == "auto" and claude_bridge.is_hard(text))
    if want_claude and not data_blocks:
        cs = claude_bridge.cached_status()
        if cs.get("available") or mode == "claude":
            yield _ev("meta", route="claude", brain="Claude")
            r = await claude_bridge.ask(text, persona.LANG_RULE[lang])
            if r["ok"]:
                yield st.tok(r["text"])
                yield st.done("Claude", "claude", claude_ms=r["ms"])
                memory.log_message(session, "assistant", st.text, "Claude")
                return
            yield _ev("meta", route="local", brain="Local", note=f"Claude unavailable: {r.get('error','')[:80]}")

    # 6. local brain + tools
    model = control.brain_model()
    yield _ev("meta", route="llm", brain="Local", model=model)
    mems = memory.relevant(text)
    fs = learning.few_shot(text)
    # Every token after the cached system+tools prefix costs ~6-8 ms of prefill on the M4, so the
    # per-turn suffix stays small: only the last exchange (if within 10 min), trimmed; the older
    # summary is used only when there is no fresh history.
    hist = _conv_history(session)
    ctxline = persona.turn_context(lang, mems, None if hist else memory.latest_summary(session), fs, voice=voice)
    user_msg = ctxline + "\n" + text + ("\n\n" + "\n\n".join(data_blocks) if data_blocks else "")
    msgs = [{"role": "system", "content": persona.system_prompt("Chandan", voice)}, *hist,
            {"role": "user", "content": user_msg}]
    tools = llm_tools()
    schemas = tool_schemas()
    stats: list[dict[str, Any]] = []
    called: list[str] = []
    try:
        direct = False
        for round_ in range(3):
            calls: list[dict[str, Any]] = []
            # tools are always sent (also on the last round) so the cached prefix never changes
            async for ev in _stream_tokens(msgs, model, st, tools=schemas, calls_out=calls,
                                           max_tokens=90 if voice else 400, stats_out=stats):
                yield ev
            if not calls or round_ == 2 or direct:
                break
            called.extend(c.get("function", {}).get("name", "?") for c in calls)
            msgs.append({"role": "assistant", "content": "", "tool_calls": calls})
            for c in calls[:3]:
                fn = c.get("function", {})
                name = fn.get("name", "")
                args = fn.get("arguments") or {}
                if isinstance(args, str):
                    try:
                        args = json.loads(args)
                    except json.JSONDecodeError:
                        args = {}
                if name == "sunday_action":
                    # generic tool: the brain restates the request as a canonical command; the fast-path router
                    # maps it to a skill, and that skill's own level (L2 / tainted → approval) still applies.
                    m = fast_match(str(args.get("text", ""))[:200], ctx)
                    if m is None:
                        msgs.append({"role": "tool", "content": "No such command. Say plainly that you can't do it yet."})
                        continue
                    name, args = m.skill.name, m.args
                    direct = True   # the skill's own reply is the answer: no second LLM round (faster, nothing to garble)
                    async for ev in _do_skill(REGISTRY[name], args, ctx, st, speaker_ok, voice, via="llm", emit_text=True):
                        if ev["type"] != "_result":
                            yield ev
                    break
                s = REGISTRY.get(name)
                if s is None or s.level == "NEVER" or s.status == "planned":
                    msgs.append({"role": "tool", "content": f"Tool {name} is not available."})
                    continue
                if name == "web_answer" and not _LIVE.search(text):
                    # small models over-use search; general knowledge is answered directly (saves ~4 s)
                    msgs.append({"role": "tool", "content": "Search not needed for this. Answer directly "
                                 "from your own knowledge, briefly, in his language."})
                    continue
                content = ""
                async for ev in _do_skill(s, args, ctx, st, speaker_ok, voice, via="llm", emit_text=False):
                    if ev["type"] == "_result":
                        content = ev["content"]
                    else:
                        yield ev
                msgs.append({"role": "tool", "content": content})
            if direct:
                break
    except Exception as e:
        if not st.parts:
            yield st.tok(ctx.t("My local brain isn't responding right now.", "Local brain abhi respond nahi kar raha."))
        yield _ev("meta", error=redact(str(e))[:200])
    if not st.parts:
        if st.blocked:
            st.blocked = False
            yield st.tok(ctx.t("Sorry, I didn't get that. Say it another way?", "Samjha nahi, thoda alag tarah se boliye?"))
        else:
            yield st.tok(ctx.t("Done.", "Ho gaya."))
    pe = [s.get("prompt_eval_count") for s in stats]
    pe_ms = [int((s.get("prompt_eval_duration") or 0) / 1e6) for s in stats]
    log.info("llm turn model=%s rounds=%d prompt_tokens=%s prefill_ms=%s gen_tok=%s tools=%s", model, len(stats), pe, pe_ms,
             [s.get("eval_count") for s in stats], called)
    yield st.done("Local", "llm", model=model, tools_offered=[s.name for s in tools], prefill_ms=pe_ms)
    memory.log_message(session, "assistant", st.text, "Local")
    _conv_save(session, msgs[1:], st.text)
    _maybe_summarize(session, model)


# ---- exact conversation transcript per session (KV-cache friendly) ----
# Previous turns are re-sent byte-for-byte as they were sent before, so Ollama's cache already holds
# them and only the new user message is prefilled (~8 ms/token). Rebuilding/trimming history every
# turn used to cost 600-800 ms. A conversation resets after 10 min idle or 10 exchanges (a reset
# falls back to the cached system+tools prefix, which is cheap).
_CONV: dict[str, dict[str, Any]] = {}
_CONV_IDLE, _CONV_MAX = 600, 10


def _conv_history(session: str) -> list[dict[str, Any]]:
    c = _CONV.get(session)
    if not c or time.time() - c["t"] > _CONV_IDLE or c["n"] >= _CONV_MAX:
        _CONV.pop(session, None)
        return []
    return list(c["msgs"])


def _conv_save(session: str, msgs: list[dict[str, Any]], reply: str) -> None:
    c = _CONV.get(session) or {"n": 0}
    _CONV[session] = {"msgs": [*msgs, {"role": "assistant", "content": reply}], "t": time.time(), "n": c["n"] + 1}


def _conv_note(session: str, text: str, reply: str) -> None:
    """Fast-path exchanges join the transcript too (so follow-ups make sense), short and plain."""
    c = _CONV.get(session)
    if c and time.time() - c["t"] <= _CONV_IDLE:
        c["msgs"] += [{"role": "user", "content": text[:200]}, {"role": "assistant", "content": reply[:200]}]
        c["t"] = time.time()
        c["n"] += 1


async def _do_skill(s: Skill, args: dict[str, Any], ctx: Ctx, st: _Stream, speaker_ok: bool,
                    voice: bool, via: str, emit_text: bool = True) -> AsyncIterator[dict[str, Any]]:
    """Run one skill and turn its outcome into events. With emit_text=False (LLM tool calls) the
    result is returned as a synthetic '_result' event for the next LLM round instead."""
    try:
        from .skillkit import validate_args
        args = validate_args(s, args)
    except ValueError as e:
        if emit_text:
            yield st.tok(ctx.t(f"I need a bit more: {e}.", f"Thoda aur batao: {e}."))
        else:
            yield {"type": "_result", "content": f"Invalid arguments: {e}"}
        return
    level, res, ap, aid = await run_skill(s, args, ctx, speaker_ok, via)
    if ap:
        yield _ev("approval", **ap)
        msg = _approval_text(ctx, ap)
        if emit_text:
            yield st.tok(msg)
        else:
            yield {"type": "_result", "content": "Approval requested from Chandan; NOT executed yet. Tell him it awaits his Yes/No."}
        return
    assert res is not None
    if res.ask:
        if emit_text:
            yield st.tok(res.ask)
        else:
            yield {"type": "_result", "content": f"Need clarification: {res.ask}"}
        return
    yield _ev("action", skill=s.name, ok=res.ok, level=level, action_id=aid,
              summary=s.describe(args), undo=bool(res.undo) and level == "L1", file=res.file,
              private=res.private)
    if not emit_text:
        body = res.text
        if s.untrusted_output:
            body = ctx.turn.ingest(s.category, body)
        yield {"type": "_result", "content": body[:6000]}
        return
    if res.needs_llm and res.ok:
        model = control.brain_model()
        async for ev in _phrase_with_llm(ctx, ctx.raw, res.text, s.category, st, model, voice):
            yield ev
        return
    yield st.tok(res.text)


async def _run_steps(steps: list[dict[str, Any]], ctx: Ctx, st: _Stream, speaker_ok: bool) -> AsyncIterator[dict[str, Any]]:
    out = []
    for step in steps:
        s = REGISTRY.get(step["skill"])
        if s is None:
            continue
        level, res, ap, _ = await run_skill(s, step.get("args", {}), ctx, speaker_ok, via="routine")
        if ap:
            yield _ev("approval", **ap)
            out.append(ctx.t(f"{ap['summary']} needs your OK", f"{ap['summary']} ke liye OK chahiye"))
        elif res is not None:
            yield _ev("action", skill=s.name, ok=res.ok, level=level, summary=s.describe(step.get("args", {})))
            out.append(res.text if res.ok else f"✗ {res.text}")
    yield st.tok(" ".join(out) or ctx.t("Done.", "Ho gaya."))


def _maybe_summarize(session: str, model: str) -> None:
    rows = memory.needs_summary(session)
    if not rows:
        return

    async def job() -> None:
        # wait until the conversation goes idle so we never evict the hot KV cache mid-chat
        last_id = rows[-1]["id"]
        await asyncio.sleep(120)
        if memory.recent(session, 1) and memory.recent(session, 1)[-1]["id"] != last_id:
            return
        convo = "\n".join(f"{r['role']}: {r['text'][:400]}" for r in rows)
        prev = memory.latest_summary(session) or ""
        try:
            s = await brain.complete(
                f"Previous summary: {prev}\n\nNew conversation:\n{convo}\n\nWrite an updated 2-3 sentence "
                "summary of what matters (facts about Chandan, decisions, open tasks).", model, max_tokens=160)
            if s:
                memory.save_summary(session, s, rows[-1]["id"])
        except Exception:
            pass

    try:
        control.track(asyncio.get_running_loop().create_task(job()))
    except RuntimeError:
        pass


async def collect(text: str, **kw: Any) -> dict[str, Any]:
    """Non-streaming helper (Telegram, tests): run handle() and gather everything."""
    out: dict[str, Any] = {"text": "", "actions": [], "approvals": [], "meta": {}, "done": {}}
    parts = []
    async for ev in handle(text, **kw):
        t = ev["type"]
        if t == "token":
            parts.append(ev["text"])
        elif t == "action":
            out["actions"].append(ev)
        elif t == "approval":
            out["approvals"].append(ev)
        elif t == "meta":
            out["meta"].update({k: v for k, v in ev.items() if k != "type"})
        elif t == "done":
            out["done"] = ev
    out["text"] = "".join(parts).strip()
    return out


async def prime() -> None:
    """Load the model and pre-fill the KV cache with the static prefix (system + tools)."""
    model = control.brain_model()
    msgs = [{"role": "system", "content": persona.system_prompt("Chandan", False)},
            {"role": "user", "content": "hi"}]
    try:
        async for _ in brain.stream_chat(msgs, model, tools=tool_schemas(), max_tokens=1):
            pass
    except Exception:
        pass
