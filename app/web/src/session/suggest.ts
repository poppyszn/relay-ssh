// What to suggest at the prompt: the rest of a command that was run before. Nothing is made up, and nothing
// is written or sent anywhere.

export interface Ran { command: string; cwd: string }

const fits = (c: string, typed: string) => c.length > typed.length && c.startsWith(typed);

/** The rest of the likeliest command: the newest from this folder, then from any, then from the shell's history. */
export function rest(typed: string, cwd: string, ran: readonly Ran[], old: readonly string[]): string {
  if (!typed.trim() || /^\s/.test(typed)) return "";
  const found = ran.findLast((r) => r.cwd === cwd && fits(r.command, typed))?.command ?? ran.findLast((r) => fits(r.command, typed))?.command ?? old.find((c) => fits(c, typed));
  return found?.slice(typed.length) ?? "";
}

/** The part up to the end of the next word, as ⌥→ takes it. */
export const word = (s: string) => /^\s*[^\s/]*\/?/.exec(s)![0] || s;

// --- what was run, in every tab ---------------------------------------------------------------------------------

// Kept apart by place: "" is this Mac, anything else a user on another machine, or another user here. What was
// typed on one is never offered on another.
const places = new Map<string, { ran: Ran[]; old: string[] }>();
const at = (place: string) => { let p = places.get(place); if (!p) places.set(place, (p = { ran: [], old: [] })); return p; };

/** Remembers a command the user ran. One that started with a space, or wasn't found, isn't kept. */
export function remember(place: string, r: { command: string; cwd: string; exitCode: number | null }) {
  if (!r.command.trim() || /^\s|[\x00-\x1f\x7f]/.test(r.command) || r.exitCode === 127) return;
  const { ran } = at(place);
  ran.push({ command: r.command.trimEnd(), cwd: r.cwd });
  if (ran.length > 4000) ran.splice(0, 1000);
}
/** Takes over what the shell remembers, newest first. */
export const learn = (place: string, history: string[]) => { at(place).old = history; };
export const suggestion = (place: string, typed: string, cwd: string) => { const p = places.get(place); return p ? rest(typed, cwd, p.ran, p.old) : ""; };

/** The history a shell on another machine told, oldest first: whole commands of one line, newest first and each once. */
export function past(base64: string): string[] {
  let text = "";
  try { text = new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))); } catch { return []; }
  return [...new Set(text.split("\n").map((l) => l.trimEnd()).filter((l) => l && l.length <= 1000 && !/^\s|[\x00-\x1f\x7f\ufffd]|\\n/.test(l)).reverse())].slice(0, 500);
}
