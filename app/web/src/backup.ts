// What the backup and restore dialogs are about. No drawing and no state.
import { plural } from "./format";

export interface Contents { connections: number; folders: number; keys: string[]; linked: { key: string; used: string[]; missing: boolean }[]; vault: boolean; locked: boolean; entries: number; path: string; skip: string[]; runbooks: number; settings: boolean }
export interface Chosen { name: string; size: number; encrypted: boolean; damaged: boolean }
export interface Clash { id: string; name: string; mine: string }
export interface Inside { runbooks: number; settings: boolean; wrong?: boolean; damaged?: boolean; created: string; connections: number; folders: number; keys: string[]; vault: boolean; entries: number; same: number; clashes: Clash[]; without: string[] }
export interface Restored { added: string[]; kept: string[]; replaced: string[]; skipped: string[]; same: string[]; commands: number; keys: string[]; vault: "" | "skipped" | "placed" | "waiting" | "failed"; entries: number; problem: string; runbooks: number; trouble: string; settings?: unknown }
export type Choice = "both" | "replace" | "skip";

export const size = (n: number) => (n < 1000 ? `${n} bytes` : n < 999_500 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`);
export const day = (at: string | number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export const howMany = (c: { connections: number; folders: number }) => plural(c.connections, "connection") + (c.folders ? ` in ${plural(c.folders, "folder")}` : "");
export const vaultName = (entries: number) => (entries ? `Vault, ${plural(entries, "entry", "entries")}` : "Vault");

/** What became of the connections, under their number. */
export function outcome(r: Restored): string {
  return [
    r.kept.length && `${r.kept.length} kept beside yours: ${r.kept.join(", ")}`,
    r.replaced.length && `${r.replaced.length} replaced: ${r.replaced.join(", ")}`,
    r.same.length && `${r.same.length} already here, unchanged`,
  ].filter(Boolean).join(" · ");
}

export interface Plan { on: boolean; every: "day" | "week" | "month"; day: number; at: string; skip: string[]; keep: number; dir: string; next: string; last?: string }
export const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const th = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
export const nth = (n: number) => `the ${th(n)}`;
export const when = (p: Plan) => `every ${p.every === "day" ? "day" : p.every === "week" ? weekdays[p.day] : `month on ${nth(p.day)}`} at ${p.at}`;
export const moment = (at: string) => new Date(at).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const partNames: Record<string, string> = { connections: "connections", keys: "SSH keys", vault: "vault", runbooks: "runbooks", settings: "settings" };
/** What goes into a backup, in words. */
export function leftIn(skip: string[]): string {
  const all = Object.keys(partNames).filter((p) => !skip.includes(p)).map((p) => partNames[p]);
  return all.length > 1 ? `your ${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : `your ${all[0] ?? "nothing"}`;
}
