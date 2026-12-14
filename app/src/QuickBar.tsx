import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { Orb, OrbState } from "./Orb";
import { chat, decide, listen, stopAll, subscribe, undo, ChatEvent } from "./api";

type Action = { skill: string; ok: boolean; summary: string; undo: boolean; action_id: number };
type Approval = { id: string; summary: string; reason: string };

export function QuickBar() {
  const win = getCurrentWindow();
  const [input, setInput] = useState("");
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState("");
  const [state, setState] = useState<OrbState>("idle");
  const [level, setLevel] = useState(0);
  const [actions, setActions] = useState<Action[]>([]);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [foot, setFoot] = useState("");
  const [fade, setFade] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fadeTimer = useRef<number>();
  const abort = useRef<AbortController>();
  const busy = useRef(false);

  const hide = useCallback(async () => {
    setFade(false);
    await win.hide();
  }, [win]);

  const scheduleFade = useCallback(() => {
    window.clearTimeout(fadeTimer.current);
    fadeTimer.current = window.setTimeout(() => {
      if (busy.current) return;
      setFade(true);
      window.setTimeout(() => { setFade(false); win.hide(); }, 550);
    }, 4500);
  }, [win]);

  const reset = () => {
    setReply(""); setActions([]); setApproval(null); setFoot(""); setFade(false);
    window.clearTimeout(fadeTimer.current);
  };

  const send = async (text: string) => {
    if (!text.trim()) return;
    reset();
    setTranscript(text);
    setInput("");
    setState("thinking");
    busy.current = true;
    abort.current?.abort();
    abort.current = new AbortController();
    const t0 = performance.now();
    let first = 0;
    try {
      for await (const ev of chat(text, {}, abort.current.signal) as AsyncGenerator<ChatEvent>) {
        if (ev.type === "token") {
          if (!first) { first = performance.now() - t0; setState("speaking"); }
          setReply((r) => r + ev.text);
        } else if (ev.type === "action") setActions((a) => [...a, ev as any]);
        else if (ev.type === "approval") setApproval(ev as any);
        else if (ev.type === "done") setFoot(`${ev.source} · ${Math.round(first)} ms first · ${ev.total_ms} ms`);
      }
    } catch (e: any) {
      setReply(`Core not reachable. Run: sunday start`);
    }
    busy.current = false;
    setState("idle");
    scheduleFade();
  };

  // voice pipeline state from core (wake word, Talk button)
  useEffect(() => {
    return subscribe("/v1/voice/stream", async (s) => {
      setLevel(s.level || 0);
      if (s.state !== "idle") {
        setVoiceMode(true);
        if (!(await win.isVisible())) { reset(); await win.show(); }
        busy.current = true;
        setState(s.state);
        if (s.transcript) setTranscript(s.transcript);
        if (s.reply) setReply(s.reply);
      } else if (busy.current && voiceModeRef.current) {
        busy.current = false;
        setState("idle");
        scheduleFade();
      }
    });
  }, []);
  const voiceModeRef = useRef(false);
  voiceModeRef.current = voiceMode;

  useEffect(() => {
    const un = tauriListen<string>("quick", (e) => {
      reset();
      setVoiceMode(false);
      if (e.payload === "talk") { setTranscript(""); setVoiceMode(true); listen(); }
      else if (e.payload && e.payload !== "type") send(e.payload);
      else { setTranscript(""); setTimeout(() => inputRef.current?.focus(), 30); }
    });
    const un2 = tauriListen("shown", () => { setTimeout(() => inputRef.current?.focus(), 30); });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { abort.current?.abort(); hide(); }
      if (e.key === "." && e.metaKey) { stopAll(); abort.current?.abort(); setState("idle"); }
    };
    window.addEventListener("keydown", onKey);
    return () => { un.then((f) => f()); un2.then((f) => f()); window.removeEventListener("keydown", onKey); };
  }, []);

  const bars = Array.from({ length: 14 }, (_, i) => 3 + Math.abs(Math.sin(i * 1.7 + performance.now() / 120)) * level * 22);

  return (
    <div className={`qb glass ${fade ? "fade" : ""}`} onMouseEnter={() => window.clearTimeout(fadeTimer.current)}
         onMouseLeave={() => !busy.current && reply && scheduleFade()} data-tauri-drag-region>
      <div className="qb-top" data-tauri-drag-region>
        <Orb state={state} level={level} size={44} />
        {voiceMode && state !== "idle" ? (
          <div className="transcript">{transcript || <span className="faint">Listening…</span>}{state === "listening" && <span className="caret" />}</div>
        ) : transcript && (state !== "idle" || reply) ? (
          <div className="transcript" onClick={() => { reset(); setTranscript(""); setTimeout(() => inputRef.current?.focus(), 30); }}>{transcript}</div>
        ) : (
          <input ref={inputRef} className="qb-input" autoFocus value={input} placeholder="Ask Sunday…"
                 onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send(input)} />
        )}
        {state === "listening" && <div className="wave">{bars.map((h, i) => <i key={i} style={{ height: h }} />)}</div>}
      </div>
      {(reply || actions.length > 0 || approval) && <div className="divider" />}
      {reply && <div className="reply">{reply}</div>}
      {actions.length > 0 && (
        <div className="chips">
          {actions.map((a, i) => (
            <span key={i} className={`chip ${a.ok ? "" : "fail"}`}>
              {a.ok ? "✓" : "✗"} {a.summary}
              {a.undo && a.action_id ? <button onClick={() => undo(a.action_id).then((r: any) => setReply(r.text))}>Undo</button> : null}
            </span>
          ))}
        </div>
      )}
      {approval && (
        <div className="approve">
          <div className="what">⚠️ {approval.summary}</div>
          <button className="btn2" onClick={async () => { await decide(approval.id, false); setApproval(null); setReply("Cancelled."); scheduleFade(); }}>Nahi</button>
          <button className="btn" onClick={async () => { const r: any = await decide(approval.id, true); setApproval(null); setReply(r.text || "Done."); scheduleFade(); }}>Haan</button>
        </div>
      )}
      <div className="qb-foot">
        <span><kbd>↩</kbd> send · <kbd>⌥Space</kbd> toggle · <kbd>Esc</kbd> close · <kbd>⌘.</kbd> stop</span>
        <span>{foot}</span>
      </div>
    </div>
  );
}
