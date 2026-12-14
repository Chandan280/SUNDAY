import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { Orb } from "./Orb";
import { api, subscribe } from "./api";

type Status = any;

async function quick(payload: string) {
  const w = await WebviewWindow.getByLabel("quickbar");
  if (!w) return;
  await w.show();
  await w.setFocus();
  await w.emit("quick", payload);
  await getCurrentWindow().hide();
}

async function openDashboard() {
  const w = await WebviewWindow.getByLabel("dashboard");
  await w?.show();
  await w?.setFocus();
  await getCurrentWindow().hide();
}

function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button className={`switch ${on ? "on" : ""}`} onClick={() => onChange(!on)} />;
}

export function Panel() {
  const [st, setSt] = useState<Status | null>(null);
  const [settings, setSettings] = useState<any>(null);
  const [recent, setRecent] = useState<any[]>([]);
  const [err, setErr] = useState("");

  const refresh = async () => {
    try {
      const [s, cfg, act] = await Promise.all([api("/v1/status"), api("/v1/settings"), api("/v1/activity?limit=6")]);
      setSt(s); setSettings(cfg); setRecent(act); setErr("");
    } catch { setErr("Core offline — run `sunday start`"); }
  };
  const patch = async (p: any) => { setSettings({ ...settings, ...p }); await api("/v1/settings", { method: "PATCH", body: JSON.stringify(p) }); refresh(); };

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000);
    const un = getCurrentWindow().listen("shown", refresh);
    return () => { clearInterval(t); un.then((f) => f()); };
  }, []);

  // native notifications (this window is always alive in the background)
  useEffect(() => {
    (async () => { if (!(await isPermissionGranted())) await requestPermission(); })();
    return subscribe("/v1/events/stream", (e) => {
      const p = e.payload || {};
      const notify = (title: string, body: string) => sendNotification({ title, body });
      if (["timer", "reminder", "battery", "download", "notify", "task_done", "site_down", "briefing"].includes(e.kind)) notify(p.title || "Sunday", p.body || "");
      if (e.kind === "approval" && p.origin !== "app") notify("Sunday needs your OK", p.summary || "");
    });
  }, []);

  const brainUp = st?.brain?.up && st?.brain?.loaded;
  const claudeOk = !!st?.claude?.available;
  const paused = settings && settings.paused_until * 1000 > Date.now();

  return (
    <div className="panel glass">
      <div className="row">
        <Orb state="idle" size={34} />
        <div className="col" style={{ gap: 2 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{err ? "Sunday is offline" : paused ? "Sunday is paused" : settings?.meeting_mode ? "Meeting mode" : "Sunday is ready"}</div>
          <div className="faint" style={{ fontSize: 11.5 }}>
            <span className={`dot ${brainUp ? "on" : "off"}`} /> {st?.brain?.model || "local brain"}{st?.low_power ? " · low power" : ""}
          </div>
        </div>
      </div>
      {err && <div className="chip fail">{err}</div>}
      <div className="big3">
        <button onClick={() => quick("talk")} disabled={settings?.meeting_mode}><span style={{ fontSize: 18 }}>🎙</span>Talk</button>
        <button onClick={() => quick("type")}><span style={{ fontSize: 18 }}>⌨︎</span>Type</button>
        <button onClick={() => quick("screen pe kya hai")}><span style={{ fontSize: 18 }}>👁</span>Read screen</button>
      </div>
      {settings && (
        <div className="col" style={{ gap: 2 }}>
          <div className="toggle"><span>Wake word “Hey Sunday”</span><Switch on={settings.wake_word} onChange={(v) => patch({ wake_word: v })} /></div>
          <div className="toggle"><span>Meeting mode</span><Switch on={settings.meeting_mode} onChange={(v) => patch({ meeting_mode: v })} /></div>
          <div className="toggle"><span>Speak replies aloud</span><Switch on={settings.speak_replies} onChange={(v) => patch({ speak_replies: v })} /></div>
          <div className="toggle"><span className={settings.missed_calls ? "" : "faint"}>Answer missed calls <span className="faint">(beta)</span></span><Switch on={settings.missed_calls} onChange={(v) => patch({ missed_calls: v })} /></div>
        </div>
      )}
      <div className="col" style={{ gap: 4 }}>
        <div className="section-title">Brain</div>
        <div className="seg">
          {["auto", "local", "claude"].map((m) => (
            <button key={m} className={settings?.brain_mode === m ? "sel" : ""} disabled={m === "claude" && !claudeOk}
                    title={m === "claude" && !claudeOk ? st?.claude?.reason : ""} onClick={() => patch({ brain_mode: m })}>
              {m[0].toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <div className="col" style={{ gap: 4 }}>
        <div className="section-title">Recent</div>
        <div className="recent">
          {recent.length === 0 && <span className="faint">Nothing yet.</span>}
          {recent.map((a) => (
            <div key={a.id} className="row" style={{ justifyContent: "space-between" }}>
              <span>{a.status.startsWith("done") ? "✓" : "✗"} {a.tool.replace(/_/g, " ")}</span>
              <span className="faint">{new Date(a.ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
          ))}
        </div>
      </div>
      <div style={{ marginTop: "auto" }}>
        <div className="divider" style={{ margin: "4px 0" }} />
        <button className="menu-item" onClick={openDashboard}><span>Open Dashboard</span><span className="faint">⌘D</span></button>
        <button className="menu-item" onClick={() => patch({ paused_until: paused ? 0 : Math.floor(Date.now() / 1000) + 3600 })}><span>{paused ? "Resume" : "Pause 1 hour"}</span></button>
        <button className="menu-item" onClick={() => invoke("quit")}><span>Quit</span><span className="faint">⌘Q</span></button>
      </div>
    </div>
  );
}
