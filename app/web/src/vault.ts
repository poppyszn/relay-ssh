// How vault entries are listed and described, and which lines on screen look like password prompts. No state.
import { plural } from "./format";

export interface Use { program?: string; path?: string; targets?: string[]; env?: string; programs?: string[] }
export interface Entry { id: string; name: string; purpose: string; uses: Use[]; remote: boolean; lastUsed: string }
/** An entry at a prompt, and how well it suits it. */
export interface Offer extends Entry { program: boolean; host: boolean; moved: boolean }
export interface VaultState { exists: boolean; unlocked: boolean; wait: number; old: boolean; waiting?: boolean; entries: Entry[] }

export const here = (target: string) => (target === "localhost" ? "this Mac" : target);
const list = (words: string[]) => (words.length < 3 ? words.join(" and ") : `${words.slice(0, 2).join(", ")} and ${words.length - 2} more`);
export const isEnv = (e: Entry) => e.uses.some((u) => u.env);

/** What an entry is for: "ssh on 10.20.8.14", or "PGPASSWORD for psql". */
export function uses(e: Entry): string {
  if (!e.uses.length) return "not used anywhere yet";
  return e.uses.map((u) => (u.env ? `${u.env} for ${list(u.programs ?? [])}` : `${u.program} on ${list((u.targets ?? []).map(here))}`)).join(" · ");
}

export function lastUsed(e: Entry, now = Date.now()): string {
  const at = Date.parse(e.lastUsed), min = Math.floor((now - at) / 60_000);
  if (!(at > 0)) return "never used";
  if (min < 1) return "just now";
  if (min < 60) return `${plural(min, "minute")} ago`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), "hour")} ago`;
  const days = Math.floor(min / 1440);
  return days < 60 ? `${plural(days, "day")} ago` : new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function found(all: Entry[], text: string): Entry[] {
  const q = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((e) => { const s = `${e.name} ${e.purpose} ${uses(e)}`.toLowerCase(); return q.every((w) => s.includes(w)); });
}

export const blankEntry = (env = false): Entry => ({ id: "", name: "", purpose: "", uses: [env ? { env: "", programs: [] } : { program: "ssh", targets: [] }], remote: false, lastUsed: "" });
export const commas = (s: string) => s.split(/[,\s]+/).filter(Boolean);

const PASSWORD = /(password|passwd|passwort|mot de passe|contraseña|senha|wachtwoord|lösenord|hasło|пароль|密码|密碼|パスワード|암호)/i;
// A key's passphrase and one-time codes are never kept or filled, whatever else the line says.
const NEVER = /(passphrase|passcode|one.?time|verification|authenticat|\botp\b|\bmfa\b|\b2fa\b|totp|\btoken\b|\bcode\b|\bpin\b|\bduo\b|new password|retype|again)/i;

/** Whether the line before the cursor asks for a password Relay may deal with. */
export const asksPassword = (line: string) => PASSWORD.test(line) && !NEVER.test(line.replace(/^\[sudo: authenticate\]/, "")); // how newer sudos begin
/** The same for text from another machine, where only the words are there to go by. */
export const asksRemotely = (line: string) => /[:：]\s*$/.test(line) && line.trim().length < 120 && asksPassword(line);
