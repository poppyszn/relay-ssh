// What to suggest at the prompt: the rest of a command that was run before. Nothing is made up, and nothing leaves
// this Mac.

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

// --- what was run here, in every tab ---------------------------------------------------------------------------

const ran: Ran[] = [];
let old: string[] = [];

/** Remembers a command the user ran on this Mac. One that started with a space, or wasn't found, isn't kept. */
export function remember(r: { command: string; cwd: string; exitCode: number | null }) {
  if (!r.command.trim() || /^\s|[\x00-\x1f\x7f]/.test(r.command) || r.exitCode === 127) return;
  ran.push({ command: r.command.trimEnd(), cwd: r.cwd });
  if (ran.length > 4000) ran.splice(0, 1000);
}
/** Takes over what the shell remembers, newest first. */
export const learn = (history: string[]) => { old = history; };
export const suggestion = (typed: string, cwd: string) => rest(typed, cwd, ran, old);
