// The one connection to Go besides the terminals: requests with answers, and events such as menu items.
const q = new URLSearchParams(location.search);
export const socketBase = q.get("socket") ?? "";
export const token = q.get("token") ?? "";
export const checks = q.get("checks");
if (q.has("token")) {
  q.delete("token");
  const next = q.toString();
  try { history.replaceState(null, "", location.pathname + (next ? `?${next}` : "") + location.hash); } catch { /* ignore */ }
}

let ws: WebSocket;
let id = 0;
const waiting = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
let onEvent: (event: string, value: string) => void = () => {};

function dropWaiting(reason: string) {
  const err = new Error(reason);
  for (const w of waiting.values()) w.rej(err);
  waiting.clear();
}

export function connectControl(handler: typeof onEvent): Promise<void> {
  onEvent = handler;
  ws = new WebSocket(`${socketBase}/control?token=${token}`);
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.event) return onEvent(m.event, m.value);
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.rej(new Error(m.error));
    else w?.res(m.body);
  };
  ws.onclose = () => dropWaiting("Relay's window lost contact with its core");
  return new Promise((res, rej) => { ws.onopen = () => res(); ws.onerror = () => rej(new Error("Relay's window lost contact with its core")); });
}

export function ask<T = unknown>(t: string, body: unknown = null): Promise<T> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Relay's window lost contact with its core"));
  return new Promise((res, rej) => { waiting.set(++id, { res, rej }); ws.send(JSON.stringify({ id, t, body })); });
}

export const copyText = (text: string) => ask("copy", text);
