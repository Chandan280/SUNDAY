// v2.0: minimal dashboard (Today + Activity + Settings basics). Full dashboard lands in v2.1.
import { useEffect, useState } from "react";
import { Orb } from "./Orb";
import { api, decide, undo } from "./api";

export function Dashboard() {
  const [today, setToday] = useState<any>(null);
  const [status, setStatus] = useState<any>(null);
  const load = async () => {
    try { setToday(await api("/v1/today")); setStatus(await api("/v1/status")); } catch { /* offline */ }
  };
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, []);
  const h = new Date().getHours();
  return (
    <div style={{ position: "absolute", inset: 0, background: "#000", padding: "44px 32px 24px", overflowY: "auto" }}>
      <div className="row" style={{ gap: 14 }}>
        <Orb state="idle" size={40} />
        <div>
          <div style={{ fontSize: 24, fontWeight: 700 }}>Good {h < 12 ? "morning" : h < 17 ? "afternoon" : "evening"}, Chandan</div>
          <div className="faint">{status ? `${status.skills} skills · ${status.brain?.model} · ${status.pending_approvals} pending` : "core offline"}</div>
        </div>
      </div>
      <div className="divider" />
      <div className="section-title">Pending approvals</div>
      {(today?.approvals || []).map((a: any) => (
        <div key={a.id} className="approve"><div className="what">{a.summary}</div>
          <button className="btn2" onClick={() => decide(a.id, false).then(load)}>Nahi</button>
          <button className="btn" onClick={() => decide(a.id, true).then(load)}>Haan</button></div>
      ))}
      <div className="section-title" style={{ marginTop: 16 }}>What Sunday did today</div>
      <div className="col" style={{ marginTop: 6 }}>
        {(today?.activity || []).map((a: any) => (
          <div key={a.id} className="row" style={{ justifyContent: "space-between", padding: "6px 10px", background: "rgba(255,255,255,0.04)", borderRadius: 8 }}>
            <span>{a.status.startsWith("done") ? "✓" : "✗"} {a.tool.replace(/_/g, " ")} <span className="faint">{a.result?.slice(0, 80)}</span></span>
            {a.can_undo ? <button className="btn2" onClick={() => undo(a.id).then(load)}>Undo</button> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
