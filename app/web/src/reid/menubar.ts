// Reid in the Mac's menu bar: a still picture of how things are, and the list behind it.
import type { AgentId } from "../agent/agents";
import { app, label } from "../app.svelte";
import { ask } from "../control";
import type { Session } from "../session/session.svelte";
import { settings } from "../settings.svelte";
import { frames } from "./frames";

export type Mood = "rest" | "busy" | "needs";
const looks: Record<Mood, string> = { rest: frames.rest[0], busy: frames.rest[7], needs: frames.rest[4] };
const icons = new Map<Mood, string>();

/** The picture as macOS wants it: black where there is something, see-through elsewhere. */
async function icon(mood: Mood): Promise<string> {
  const had = icons.get(mood);
  if (had) return had;
  // Reid stands at 2,7 in his bar: 12 wide, with his line above him.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="1 7.5 22 22">${looks[mood].replace(/var\(--bg\)/g, "#fff").replace(/var\(--[\w-]+\)/g, "#000")}</svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = document.createElement("canvas"), g = c.getContext("2d")!;
  c.width = c.height = 44;
  g.drawImage(img, 0, 0, 44, 44);
  const px = g.getImageData(0, 0, 44, 44);
  for (let i = 0; i < px.data.length; i += 4) { px.data[i + 3] = (px.data[i + 3] * (255 - px.data[i])) / 255; px.data[i] = px.data[i + 1] = px.data[i + 2] = 0; }
  g.putImageData(px, 0, 0);
  const out = c.toDataURL("image/png").split(",")[1];
  icons.set(mood, out);
  return out;
}

/** What is going on, in words for the menu. */
export interface Doing { tab: Session; name: string; state: "needs" | "working" | "failed" | "finished"; what: string; agent?: AgentId }

/** What needs you, then what is running, then what ended out of sight. Mission control and the menu show the same. */
export function doing(): Doing[] {
  const first: Doing[] = [], rest: Doing[] = [], chat = app.sideChat;
  for (const s of app.tabs) {
    const { name } = label(s, false), t = s.talk, ask = t?.asks[0], agent = t?.agent, mine = chat?.ask && chat.askTab === s ? chat.ask : undefined;
    const line = (c: unknown) => String(c ?? "").trim().split("\n")[0].slice(0, 200);
    if (ask) first.push({ tab: s, name, state: "needs", agent, what: line(ask.input.command ?? ask.input.file_path) || "Has a question" });
    else if (t?.elsewhere) first.push({ tab: s, name, state: "needs", agent, what: t.elsewhere });
    else if (mine) first.push({ tab: s, name, state: "needs", agent: chat!.agent, what: line(mine.command) || mine.why });
    else if (s.pending) first.push({ tab: s, name, state: "needs", what: line(s.pending.command) });
    else if (s.asking || s.card?.open) first.push({ tab: s, name, state: "needs", what: "Waits for a password" });
    else if (t) { if (t.state === "working") rest.push({ tab: s, name, state: "working", agent, what: "Working" }); }
    else if (app.busy.includes(s)) rest.push({ tab: s, name, state: "working", what: line(s.command) });
    else if (s.unseen) rest.push({ tab: s, name, state: s.unseen === "failed" ? "failed" : "finished", what: "" });
  }
  return [...first, ...rest];
}

/** The same in words for the menu. */
export function status(): { mood: Mood; label: string; rows: { tab: string; text: string }[] } {
  const all = doing(), has = (s: Doing["state"]) => all.some((d) => d.state === s);
  const says = (d: Doing) => d.state === "needs" ? "needs you" : d.state === "working" ? (d.agent ? "working" : d.what.slice(0, 60)) : d.state;
  return { mood: has("needs") ? "needs" : all.length ? "busy" : "rest", label: has("needs") ? "needs you" : "", rows: all.slice(0, 20).map((d) => ({ tab: String(d.tab.id), text: `${d.name}: ${says(d)}` })) };
}

let last = "", timer = 0;
export function follow() {
  const now = settings.menuBar ? { shown: true, ...status() } : { shown: false, mood: "rest" as Mood, label: "", rows: [] }, text = JSON.stringify(now);
  if (text === last) return;
  clearTimeout(timer);
  timer = window.setTimeout(async () => { // short commands come and go without a flicker up there
    last = text;
    await ask("menubar", { ...now, icon: now.shown ? await icon(now.mood) : undefined }).catch(() => {});
  }, 700);
}
