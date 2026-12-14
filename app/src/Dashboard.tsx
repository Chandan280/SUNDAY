// v2.1 dashboard: sidebar (Today / Activity / Memory / Learned / Calls / Claude answers / Settings) + status dots.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Orb } from "./Orb";
import { api, decide, undo } from "./api";

type Page = "today" | "life" | "routines" | "activity" | "memory" | "learned" | "calls" | "claude" | "settings";
const PAGES: [Page, string][] = [
  ["today", "Today"], ["life", "Life & study"], ["routines", "Routines"], ["activity", "Activity"], ["memory", "Memory"], ["learned", "Learned"],
  ["calls", "Calls"], ["claude", "Claude answers"], ["settings", "Settings"],
];
const ago = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function Card({ title, children, style }: { title: string; children: any; style?: any }) {
  return (
    <div className="glass card" style={style}>
      <div className="section-title" style={{ marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  );
}

function Activity({ items, reload }: { items: any[]; reload: () => void }) {
  if (!items?.length) return <div className="faint">Nothing yet.</div>;
  return (
    <div className="col">
      {items.map((a) => (
        <div key={a.id} className="item">
          <span className={a.status.startsWith("done") ? "ok" : "bad"}>{a.status.startsWith("done") ? "✓" : "✗"}</span>
          <span style={{ flex: 1 }}>{a.tool.replace(/_/g, " ")} <span className="faint">{(a.result || "").slice(0, 90)}</span></span>
          <span className="faint">{ago(a.ts)}</span>
          {a.can_undo ? <button className="btn2 sm" onClick={() => undo(a.id).then(reload)}>Undo</button> : null}
        </div>
      ))}
    </div>
  );
}

function Today({ status }: { status: any }) {
  const [t, setT] = useState<any>(null);
  const [brief, setBrief] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const load = () => api("/v1/today").then(setT).catch(() => {});
  useEffect(() => { load(); const i = setInterval(load, 5000); return () => clearInterval(i); }, []);
  useEffect(() => { if (t?.briefing?.text && !brief) setBrief(t.briefing.text); }, [t]);
  const h = new Date().getHours();
  const play = async () => {
    setBusy(true);
    try {
      const b = brief || (await api("/v1/briefing")).text;
      setBrief(b);
      await api("/v1/tts", { method: "POST", body: JSON.stringify({ text: b, format: "play" }) });
    } finally { setBusy(false); }
  };
  return (
    <>
      <div className="row" style={{ gap: 14 }}>
        <Orb state={busy ? "speaking" : "idle"} size={44} />
        <div>
          <div className="h1">Good {h < 12 ? "morning" : h < 17 ? "afternoon" : "evening"}, Chandan</div>
          <div className="faint">{status ? `${status.skills} skills · ${status.brain?.model} · battery ${status.power?.battery ?? "?"}%` : "core offline"}</div>
        </div>
      </div>
      <Card title="Briefing" style={{ marginTop: 18 }}>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <div style={{ flex: 1, lineHeight: 1.5 }} className={brief ? "" : "faint"}>{brief || "Press Play for today's briefing: weather, calendar and timers."}</div>
          <button className="btn" disabled={busy} onClick={play}>{busy ? "…" : "▶ Play"}</button>
          <button className="btn2" disabled={busy} onClick={() => api("/v1/briefing").then((r) => setBrief(r.text))}>Refresh</button>
        </div>
      </Card>
      <div className="grid3">
        <Card title={`Needs your OK (${t?.approvals?.length || 0})`}>
          {(t?.approvals || []).length === 0 && <div className="faint">Nothing pending.</div>}
          {(t?.approvals || []).map((a: any) => (
            <div key={a.id} className="approve"><div className="what">{a.summary}</div>
              <button className="btn2 sm" onClick={() => decide(a.id, false).then(load)}>Nahi</button>
              <button className="btn sm" onClick={() => decide(a.id, true).then(load)}>Haan</button></div>
          ))}
        </Card>
        <Card title="Done today"><Activity items={(t?.activity || []).slice(0, 8)} reload={load} /></Card>
        <Card title="Calls">
          {(t?.calls || []).length === 0 ? <div className="faint">No missed calls today.</div> :
            t.calls.map((c: any) => <div key={c.id} className="item">{c.caller} <span className="faint">{ago(c.ts)}</span></div>)}
        </Card>
      </div>
    </>
  );
}

function ActivityPage() {
  const [items, setItems] = useState<any[]>([]);
  const load = () => api("/v1/activity").then(setItems).catch(() => {});
  useEffect(() => { load(); }, []);
  return <><div className="h1">Activity</div><div className="faint sub">Everything Sunday did, newest first. Undo where possible.</div><Activity items={items} reload={load} /></>;
}

function MemoryPage() {
  const [m, setM] = useState<any>(null);
  const [text, setText] = useState("");
  const [edit, setEdit] = useState<{ id: number; text: string } | null>(null);
  const load = () => api("/v1/memory").then(setM).catch(() => {});
  useEffect(() => { load(); }, []);
  const add = async () => { if (!text.trim()) return; await api("/v1/memory", { method: "POST", body: JSON.stringify({ text }) }); setText(""); load(); };
  return (
    <>
      <div className="h1">Memory</div>
      <div className="faint sub">What Sunday knows about you. Only relevant facts are used in a reply. Forget removes it everywhere and it is never used for training.</div>
      <div className="row"><input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a fact, e.g. my exam is on 20 Dec" onKeyDown={(e) => e.key === "Enter" && add()} />
        <button className="btn" onClick={add}>Add</button></div>
      <div className="col" style={{ marginTop: 12 }}>
        {(m?.facts || []).length === 0 && <div className="faint">No facts yet. Say "yaad rakhna ki …".</div>}
        {(m?.facts || []).map((f: any) => (
          <div key={f.id} className="item">
            {edit?.id === f.id ? (
              <input className="field" autoFocus value={edit!.text} onChange={(e) => setEdit({ id: f.id, text: e.target.value })}
                onKeyDown={async (e) => { if (e.key === "Enter") { await api(`/v1/memory/${f.id}`, { method: "PATCH", body: JSON.stringify({ text: edit!.text }) }); setEdit(null); load(); } if (e.key === "Escape") setEdit(null); }} />
            ) : <span style={{ flex: 1 }}>{f.text} {f.kind === "preference" && <span className="tag">pref</span>}</span>}
            <button className="btn2 sm" onClick={() => setEdit({ id: f.id, text: f.text })}>Edit</button>
            <button className="btn2 sm" onClick={() => api(`/v1/memory/${f.id}`, { method: "DELETE" }).then(load)}>Forget</button>
          </div>
        ))}
      </div>
      <div className="section-title" style={{ marginTop: 20 }}>Conversation summaries</div>
      <div className="col" style={{ marginTop: 6 }}>{(m?.summaries || []).slice(0, 10).map((s: any) => <div key={s.id} className="item faint">{s.text}</div>)}</div>
    </>
  );
}

function LifePage() {
  const [d, setD] = useState<any>(null);
  useEffect(() => { api("/v1/life").then(setD).catch(() => {}); }, []);
  if (!d) return <div className="faint">Loading…</div>;
  return (
    <div className="grid2">
      <Card title={`Spent, last 30 days · ₹${Math.round(d.expenses_total)}`}>
        {d.expenses.length ? d.expenses.map((e: any) => <div key={e.category} className="item"><span style={{ flex: 1 }}>{e.category}</span><span>₹{Math.round(e.s)}</span></div>)
          : <div className="faint">Say “spent 120 on lunch”.</div>}
      </Card>
      <Card title="Habits this week">
        {d.habits.length ? d.habits.map((h: any) => <div key={h.habit} className="item"><span style={{ flex: 1 }}>{h.habit}</span><span className="faint">{h.week}× · streak {h.streak}</span></div>)
          : <div className="faint">Say “aaj gym gaya” or “2 glass paani piya”.</div>}
      </Card>
      <Card title="Classes today">
        {d.timetable_today.length ? d.timetable_today.map((c: any, i: number) => <div key={i} className="item"><span className="faint">{c.start}</span><span style={{ flex: 1 }}>{c.subject}</span><span className="faint">{c.room}</span></div>)
          : <div className="faint">No classes. Say “add class DBMS monday 10am”.</div>}
      </Card>
      <Card title="Study">
        <div className="item"><span style={{ flex: 1 }}>Flashcards due</span><span>{d.flashcards_due} / {d.flashcards_total}</span></div>
        <div className="item"><span style={{ flex: 1 }}>Journal entries</span><span>{d.journal_count}</span></div>
        {d.deadlines.map((x: any, i: number) => <div key={i} className="item"><span style={{ flex: 1 }}>{x.title}</span><span className="faint">{new Date(x.due * 1000).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}</span></div>)}
      </Card>
    </div>
  );
}

function RoutinesPage() {
  const [rs, setRs] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [trig, setTrig] = useState("");
  const [steps, setSteps] = useState("");
  const [msg, setMsg] = useState("");
  const load = () => api("/v1/routines").then(setRs).catch(() => {});
  useEffect(() => { load(); }, []);
  const save = async () => {
    setMsg("");
    const lines = steps.split("\n").map((l) => l.trim()).filter(Boolean);
    const out: any[] = [];
    for (const l of lines) {
      const r = await api(`/v1/route?text=${encodeURIComponent(l)}`);
      if (!r.skill) { setMsg(`I don't understand the step “${l}”. Use a command you would say.`); return; }
      out.push({ skill: r.skill, args: r.args });
    }
    if (!name || !out.length) { setMsg("Give it a name and at least one step."); return; }
    await api("/v1/routines", { method: "POST", body: JSON.stringify({ name, triggers: trig.split(",").map((t) => t.trim()).filter(Boolean), steps: out }) });
    setName(""); setTrig(""); setSteps(""); load();
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      {rs.map((r) => (
        <div key={r.id} className="glass card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <b>{r.name}</b>
            {r.builtin ? <span className="faint">built-in</span> : <button className="btn2 sm" onClick={() => api(`/v1/routines/${r.id}`, { method: "DELETE" }).then(load)}>Delete</button>}
          </div>
          <div className="faint">Say: {r.triggers.join(" · ")}</div>
          <div>{r.steps.map((s: any) => s.skill.replace(/_/g, " ")).join(" → ")}</div>
        </div>
      ))}
      <Card title="New routine">
        <input className="field" placeholder="Name (e.g. Gym time)" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="field" placeholder="Trigger phrases, comma separated (e.g. gym time, gym jaa raha hoon)" value={trig} onChange={(e) => setTrig(e.target.value)} />
        <textarea className="field" rows={4} placeholder={"One command per line, as you'd say it:\nvolume 60\nplay workout music\ntimer 45 minutes"} value={steps} onChange={(e) => setSteps(e.target.value)} />
        {msg && <div className="chip fail">{msg}</div>}
        <button className="btn" onClick={save}>Save routine</button>
      </Card>
    </div>
  );
}

function LearnedPage() {
  const [d, setD] = useState<any>(null);
  const load = () => api("/v1/learned").then(setD).catch(() => {});
  useEffect(() => { load(); }, []);
  return (
    <>
      <div className="h1">Learned</div>
      <div className="faint sub">Phrases the brain handled correctly 3+ times become instant shortcuts. Remove any that are wrong.</div>
      <div className="col">
        {(d?.patterns || []).length === 0 && <div className="faint">Nothing learned yet.</div>}
        {(d?.patterns || []).map((p: any) => (
          <div key={p.id} className="item">
            <span style={{ flex: 1 }}>“{p.utterance}” → <b>{p.skill}</b> <span className="faint">{p.hits} hits · {p.active ? "active" : "learning"}</span></span>
            <button className="btn2 sm" onClick={() => api(`/v1/learned/${p.id}`, { method: "DELETE" }).then(load)}>Remove</button>
          </div>
        ))}
      </div>
      <div className="section-title" style={{ marginTop: 20 }}>Preferences</div>
      <div className="col" style={{ marginTop: 6 }}>
        {(d?.prefs || []).length === 0 && <div className="faint">No preferences yet.</div>}
        {(d?.prefs || []).map((p: any) => (
          <div key={p.key} className="item"><span style={{ flex: 1 }}>{p.key}: <b>{p.value}</b></span>
            <button className="btn2 sm" onClick={() => api(`/v1/prefs/${encodeURIComponent(p.key)}`, { method: "DELETE" }).then(load)}>Forget</button></div>
        ))}
      </div>
    </>
  );
}

function CallsPage() {
  const [t, setT] = useState<any>(null);
  useEffect(() => { api("/v1/today").then(setT).catch(() => {}); }, []);
  return (
    <>
      <div className="h1">Calls</div>
      <div className="faint sub">Planned, not built: macOS has no public API for incoming or missed calls, so Sunday cannot read or answer them reliably for free. See docs/skills.md.</div>
      {(t?.calls || []).map((c: any) => <div key={c.id} className="item">{c.caller} <span className="faint">{ago(c.ts)}</span></div>)}
    </>
  );
}

function ClaudePage({ status }: { status: any }) {
  const [a, setA] = useState<any[]>([]);
  useEffect(() => { api("/v1/claude/answers").then(setA).catch(() => {}); }, []);
  return (
    <>
      <div className="h1">Claude answers</div>
      <div className="faint sub">Claude bridge: {status?.claude?.available ? "available (your Pro plan via the claude CLI)" : `inactive. ${status?.claude?.reason || ""}`}</div>
      <div className="col">
        {a.length === 0 && <div className="faint">No Claude answers yet.</div>}
        {a.map((x) => (
          <div key={x.id} className="glass card">
            <div style={{ fontWeight: 600 }}>{x.question}</div>
            <div style={{ whiteSpace: "pre-wrap", marginTop: 6, userSelect: "text" }}>{x.answer}</div>
            <div className="faint" style={{ marginTop: 6 }}>{ago(x.ts)} · {(x.ms / 1000).toFixed(1)} s</div>
          </div>
        ))}
      </div>
    </>
  );
}

function VoiceId() {
  const [v, setV] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const load = () => api("/v1/voiceid").then(setV).catch(() => {});
  useEffect(() => { load(); }, []);
  const enroll = async () => {
    setMsg("Say 3 short sentences, one after another, e.g. “Sunday, aaj ka mausam batao.”");
    try { await api("/v1/voiceid/enroll", { method: "POST" }); setMsg("✓ Voice ID on. Other voices can only do read-only things."); }
    catch { setMsg("Didn't catch 3 clear sentences (is the mic allowed?). Try again."); }
    load();
  };
  return (
    <div style={{ marginTop: 12 }}>
      <div className="faint" style={{ marginBottom: 6 }}>Voice ID {v?.enabled ? <span className="tag">on</span> : <span className="tag">off</span>}</div>
      <button className="btn2 sm" onClick={enroll}>{v?.enrolled ? "Re-enroll my voice" : "Enroll my voice"}</button>{" "}
      {v?.enrolled && <button className="btn2 sm" onClick={() => api("/v1/voiceid", { method: "DELETE" }).then(load)}>Forget voiceprint</button>}
      {msg && <div className="faint sm" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  );
}

function SettingsPage({ status }: { status: any }) {
  const [s, setS] = useState<any>(null);
  const [voices, setVoices] = useState<any[]>([]);
  const [doc, setDoc] = useState<any[] | null>(null);
  useEffect(() => {
    api("/v1/settings").then(setS).catch(() => {});
    api("/v1/voices").then(setVoices).catch(() => {});
    api("/v1/doctor").then(setDoc).catch(() => setDoc([]));
  }, []);
  const set = async (patch: any) => setS(await api("/v1/settings", { method: "PATCH", body: JSON.stringify(patch) }));
  const preview = (v: string) => api("/v1/tts", { method: "POST", body: JSON.stringify({ text: "Namaste Chandan, main Sunday hoon. How can I help?", voice: v, format: "play" }) });
  const openPane = (url: string) => invoke("open_settings_pane", { url }).catch(() => {});
  if (!s) return <div className="faint">Loading…</div>;
  const Toggle = ({ k, label }: { k: string; label: string }) => (
    <div className="toggle"><span>{label}</span><button className={`switch ${s[k] ? "on" : ""}`} onClick={() => set({ [k]: !s[k] })} /></div>
  );
  return (
    <>
      <div className="h1">Settings</div>
      <div className="grid2">
        <Card title="Voice">
          <div className="col">
            {voices.map((v) => (
              <div key={v.id} className="item">
                <input type="radio" checked={s.voice === v.id} onChange={() => set({ voice: v.id })} />
                <span style={{ flex: 1 }}>{v.label} <span className="faint">{v.id}</span></span>
                <button className="btn2 sm" onClick={() => preview(v.id)}>▶ Preview</button>
              </div>
            ))}
          </div>
          <Toggle k="speak_replies" label="Speak replies" />
          <Toggle k="wake_word" label="“Hey Sunday” wake word" />
          <VoiceId />
        </Card>
        <Card title="Brain">
          <div className="faint" style={{ marginBottom: 6 }}>Model</div>
          <select className="field" value={s.model} onChange={(e) => set({ model: e.target.value })}>
            {(status?.brain?.models || [s.model]).map((m: string) => <option key={m}>{m}</option>)}
          </select>
          <div className="faint" style={{ margin: "12px 0 6px" }}>Mode</div>
          <div className="seg">
            {["auto", "local", "claude"].map((m) => (
              <button key={m} className={s.brain_mode === m ? "sel" : ""} disabled={m === "claude" && !status?.claude?.available}
                onClick={() => set({ brain_mode: m })}>{m[0].toUpperCase() + m.slice(1)}</button>
            ))}
          </div>
          <div className="faint" style={{ margin: "12px 0 6px" }}>Hotkey</div>
          <div><kbd>⌥ Space</kbd> quick bar · <kbd>⌘⇧D</kbd> dashboard</div>
          <div className="faint" style={{ margin: "12px 0 6px" }}>Briefing time</div>
          <input className="field" type="time" value={s.briefing_time} onChange={(e) => set({ briefing_time: e.target.value })} />
        </Card>
        <Card title="Telegram">
          <div className="row"><span className={`dot ${status?.telegram?.configured ? "on" : "off"}`} />{status?.telegram?.configured ? "Connected (allow-listed to you only)" : "Not set up"}</div>
          {!status?.telegram?.configured && (
            <ol className="steps">
              <li>Telegram → @BotFather → /newbot → copy the token.</li>
              <li>Terminal: <code>cd ~/Desktop/SUNDAY/core && .venv/bin/python -m sunday.secrets set TELEGRAM_BOT_TOKEN</code></li>
              <li>Send /start to your bot; it replies with your ID.</li>
              <li><code>.venv/bin/python -m sunday.secrets set TELEGRAM_USER_ID</code></li>
            </ol>
          )}
        </Card>
        <Card title="Permissions & health">
          {doc === null ? <div className="faint">Checking… (can take a few seconds)</div> : (
            <div className="col">
              {doc.map((c) => (
                <div key={c.name} className="item">
                  <span className={`dot ${c.ok ? "on" : "off"}`} />
                  <span style={{ flex: 1 }}>{c.name} <span className="faint">{c.ok ? c.detail : (c.detail || "").slice(0, 60)}</span></span>
                  {!c.ok && c.fix?.startsWith("x-apple.systempreferences:") && <button className="btn2 sm" onClick={() => openPane(c.fix)}>Open</button>}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

export function Dashboard() {
  const [page, setPage] = useState<Page>("today");
  const [status, setStatus] = useState<any>(null);
  useEffect(() => {
    const load = () => api("/v1/status").then(setStatus).catch(() => setStatus(null));
    load(); const i = setInterval(load, 5000); return () => clearInterval(i);
  }, []);
  const dots: [string, boolean][] = [
    ["Brain", !!status?.brain?.loaded], ["Telegram", !!status?.telegram?.configured], ["Claude", !!status?.claude?.available],
  ];
  return (
    <div className="dash">
      <aside className="side">
        <div className="row" style={{ padding: "0 8px 14px" }}><Orb state="idle" size={22} /><b>Sunday</b></div>
        {PAGES.map(([id, label]) => (
          <button key={id} className={`nav ${page === id ? "sel" : ""}`} onClick={() => setPage(id)}>{label}</button>
        ))}
        <div style={{ marginTop: "auto", padding: 8 }} className="col">
          {dots.map(([n, on]) => <div key={n} className="row faint" style={{ gap: 8 }}><span className={`dot ${on ? "on" : "off"}`} />{n}</div>)}
          {status?.pending_approvals ? <div className="row" style={{ gap: 8, color: "var(--red)" }}>● {status.pending_approvals} pending</div> : null}
        </div>
      </aside>
      <main className="main">
        {page === "today" && <Today status={status} />}
        {page === "activity" && <ActivityPage />}
        {page === "memory" && <MemoryPage />}
        {page === "life" && <LifePage />}
        {page === "routines" && <RoutinesPage />}
        {page === "learned" && <LearnedPage />}
        {page === "calls" && <CallsPage />}
        {page === "claude" && <ClaudePage status={status} />}
        {page === "settings" && <SettingsPage status={status} />}
      </main>
    </div>
  );
}
