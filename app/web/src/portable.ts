// The settings that move to another Mac in a backup: how Relay looks and behaves. What protects something, or says
// yes to something, is decided on each Mac: locking, asking before a paste, blocks on servers, connected agents.
import { change, settings, type Settings } from "./settings.svelte";
import { usual } from "./shortcuts.svelte";
import { names } from "./views/detect";

type Check = (v: any) => unknown; // undefined: not taken
const one = (...all: string[]): Check => (v) => (all.includes(v) ? v : undefined);
const yes: Check = (v) => (typeof v === "boolean" ? v : undefined);
const num = (low: number, high: number): Check => (v) => (typeof v === "number" && v >= low && v <= high ? v : undefined);
const each = (ok: (k: string, v: unknown) => boolean): Check => (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k, x]) => ok(k, x))) : undefined);

const checks: Partial<Record<keyof Settings, Check>> = {
  theme: one("system", "dark", "light"), scale: num(0.8, 2), motion: one("system", "reduced"), line: num(1.2, 2), contrast: yes,
  font: (v) => (typeof v === "string" && /^[\w .-]{0,60}$/.test(v) ? v : undefined), keepPrompt: yes, welcomed: yes, lines: num(5000, 1_000_000), suggest: yes, tabsBack: yes, optionIsMeta: yes,
  bell: one("flash", "sound", "off"), notify: yes, notifySound: yes, views: one("auto", "offer", "never"), viewMax: num(1, 100),
  hidden: each((k, v) => k in names && typeof v === "boolean"), original: each((_, v) => typeof v === "boolean"), folded: each((_, v) => typeof v === "boolean"),
  keys: each((k, v) => k in usual && typeof v === "string" && /^(⌥?⌘⇧?[A-Z0-9,./;'\\[\]`+−↑↓←→=-])?$/.test(v)),
  retries: num(0, 50), menuBar: yes, reid: yes, reidSay: yes, reidQuote: yes, reidIdle: yes, reidStatus: yes,
};

export const portable = (): Partial<Settings> => Object.fromEntries(Object.keys(checks).map((k) => [k, settings[k as keyof Settings]]));

/** What can be used of settings from a backup. */
export function taken(from: unknown): Partial<Settings> {
  if (!from || typeof from !== "object" || Array.isArray(from)) return {};
  return Object.fromEntries(Object.entries(checks).map(([k, ok]) => [k, ok((from as Record<string, unknown>)[k])]).filter(([, v]) => v !== undefined));
}
export function take(from: unknown) {
  for (const [k, v] of Object.entries(taken(from))) change(k as keyof Settings, v as never);
}
