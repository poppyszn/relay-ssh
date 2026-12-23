// Reid in the Mac's menu bar: a still picture of how things are, and the list behind it.
import { app, label } from "../app.svelte";
import { ask } from "../control";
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
export function status(): { mood: Mood; label: string; rows: { tab: string; text: string }[] } {
  const rows: { tab: string; text: string }[] = [];
  let needs = 0;
  for (const s of app.tabs) {
    const l = label(s, false), wants = !!s.asking || !!s.card?.open || !!s.talk?.asks.length || !!s.talk?.elsewhere || (!!app.sideChat?.ask && app.sideChat.askTab === s);
    const working = s.talk ? s.talk.state === "working" : app.busy.includes(s);
    if (wants) { needs++; rows.unshift({ tab: String(s.id), text: `${l.name}: needs you` }); }
    else if (working) rows.push({ tab: String(s.id), text: s.talk ? `${l.name}: working` : `${l.name}: ${s.command.trim().split("\n")[0].slice(0, 60)}` });
    else if (s.unseen) rows.push({ tab: String(s.id), text: `${l.name}: ${s.unseen === "failed" ? "failed" : "finished"}` });
  }
  const busy = rows.length - needs;
  return { mood: needs ? "needs" : busy ? "busy" : "rest", label: needs ? "needs you" : "", rows: rows.slice(0, 20) };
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
