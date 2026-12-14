// Thin client for SUNDAY core (127.0.0.1 only, bearer token read from App Support via Rust).
import { invoke } from "@tauri-apps/api/core";

export const CORE = "http://127.0.0.1:8765";
let token: string | null = null;

async function tok(): Promise<string> {
  if (token) return token;
  try {
    token = await invoke<string>("core_token");
  } catch {
    token = (import.meta as any).env?.VITE_SUNDAY_TOKEN ?? "";
  }
  return token!;
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(CORE + path, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${await tok()}`, ...(init.headers || {}) },
  });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

export type ChatEvent =
  | { type: "meta"; route?: string; brain?: string; skill?: string; model?: string }
  | { type: "token"; text: string }
  | { type: "action"; skill: string; ok: boolean; level: string; summary: string; undo: boolean; action_id: number }
  | { type: "approval"; id: string; summary: string; reason: string }
  | { type: "done"; source: string; route: string; first_token_ms: number; total_ms: number }
  | { type: "error"; error: string };

/** POST /v1/chat and yield SSE events as they arrive. */
export async function* chat(text: string, opts: { voice?: boolean; brain?: string } = {}, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
  const r = await fetch(CORE + "/v1/chat", {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${await tok()}` },
    body: JSON.stringify({ text, session: "app", origin: "app", voice: !!opts.voice, brain: opts.brain || null }),
  });
  if (!r.body) return;
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (chunk.startsWith("data: ")) yield JSON.parse(chunk.slice(6));
    }
  }
}

/** Subscribe to an SSE GET endpoint (with auth header); returns a stop function. */
export function subscribe(path: string, onEvent: (e: any) => void): () => void {
  const ctl = new AbortController();
  (async () => {
    for (;;) {
      try {
        const r = await fetch(CORE + path, { signal: ctl.signal, headers: { authorization: `Bearer ${await tok()}` } });
        const reader = r.body!.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const c = buf.slice(0, i);
            buf = buf.slice(i + 2);
            if (c.startsWith("data: ")) onEvent(JSON.parse(c.slice(6)));
          }
        }
      } catch (e) {
        if (ctl.signal.aborted) return;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  })();
  return () => ctl.abort();
}

export const decide = (id: string, approve: boolean) =>
  api(`/v1/approvals/${id}`, { method: "POST", body: JSON.stringify({ approve, by: "app" }) });
export const undo = (actionId: number) => api(`/v1/actions/${actionId}/undo`, { method: "POST" });
export const stopAll = () => api("/v1/stop", { method: "POST", headers: { "x-sunday-origin": "app" } });
export const listen = () => api("/v1/voice/listen", { method: "POST" });
