// Relay's own settings as the assistant may change them. Looks change at once and can be undone; what decides
// about safety, data or the keyboard asks. Its own limits aren't here at all.
import { reserved } from "../keys";
import { change, fonts, settings, type Settings } from "../settings.svelte";
import { holder, keysOf, setKeys, usual } from "../shortcuts.svelte";
import { names } from "../views/detect";

export interface Control {
  name: string; title: string; values: string; asks: boolean;
  get(): unknown;
  /** Checks a value and returns it as it is kept, or throws words for the assistant. */
  read(v: unknown): unknown;
  set(v: any): void;
}

/** A value as the assistant gave it: its tool takes text, so a number or a list can come as JSON. */
export function given(c: Pick<Control, "read">, v: unknown): unknown {
  try { return c.read(v); } catch (e) {
    let parsed: unknown;
    try { parsed = JSON.parse(v as string); } catch { throw e; }
    return c.read(parsed);
  }
}

const bad = (c: string): never => { throw new Error(`That value can't be used. Possible: ${c}`); };
const one = (all: readonly string[]) => ({ values: all.map((v) => `"${v}"`).join(", "), read: (v: unknown) => (all.includes(v as string) ? v : bad(all.join(", "))) });
const yes = { values: "true or false", read: (v: unknown) => (typeof v === "boolean" ? v : bad("true or false")) };
const num = (low: number, high: number, unit = "", whole = false) => ({ values: `${low} to ${high}${unit ? ` ${unit}` : ""}`, read: (v: unknown) => (typeof v === "number" && v >= low && v <= high && (!whole || Number.isInteger(v)) ? v : bad(`${low} to ${high}`)) });

const kinds = Object.keys(names);
const s = <K extends keyof Settings>(key: K) => ({ get: () => settings[key], set: (v: Settings[K]) => change(key, v) });

export function controls(actions: { id: string; title: string }[]): Control[] {
  return [
    { name: "theme", title: "Theme", asks: false, ...one(["system", "dark", "light"]), ...s("theme") },
    { name: "text_size", title: "Text size", asks: false, ...num(10.4, 26, "points; 13 is normal"), get: () => Math.round(settings.scale * 130) / 10, set: (v: number) => change("scale", v / 13) },
    { name: "line_height", title: "Line height", asks: false, ...num(1.2, 2), ...s("line") },
    { name: "terminal_font", title: "Terminal font", asks: false, ...one(["Geist Mono", ...fonts()]), get: () => settings.font || "Geist Mono", set: (v: string) => change("font", v === "Geist Mono" ? "" : v) },
    { name: "motion", title: "Motion", asks: false, ...one(["system", "reduced"]), ...s("motion") },
    { name: "more_contrast", title: "More contrast", asks: false, ...yes, ...s("contrast") },
    { name: "bell", title: "Bell", asks: false, ...one(["flash", "sound", "off"]), ...s("bell") },
    { name: "views", title: "Tables, logs and JSON in their own shape", asks: false, ...one(["auto", "offer", "never"]), ...s("views") },
    { name: "views_off", title: "Kinds of view that are off", asks: false, values: `a list of any of ${kinds.join(", ")}`,
      read: (v) => (Array.isArray(v) && v.every((x) => kinds.includes(x)) ? v : bad(`a list of any of ${kinds.join(", ")}`)),
      get: () => Object.keys(settings.hidden).filter((x) => settings.hidden[x]), set: (v: string[]) => change("hidden", Object.fromEntries(v.map((x) => [x, true]))) },
    { name: "views_up_to_mb", title: "Largest output formatted by itself, in MB", asks: false, ...num(1, 100), ...s("viewMax") },
    { name: "keep_my_prompt", title: "Keep my shell's own prompt (from the next tab)", asks: false, ...yes, ...s("keepPrompt") },
    { name: "command_suggestions", title: "Suggest earlier commands while typing", asks: false, ...yes, ...s("suggest") },
    { name: "option_is_meta", title: "Option key acts as Meta", asks: false, ...yes, ...s("optionIsMeta") },
    { name: "scrollback_lines", title: "Scrollback lines per tab", asks: true, ...num(5000, 1_000_000, "", true), ...s("lines") },
    { name: "ask_before_pasting_lines", title: "Ask before pasting several lines", asks: true, ...yes, ...s("askPaste") },
    { name: "blocks_on_servers", title: "Blocks on other machines", asks: true, ...one(["ask", "always", "never"]), ...s("remote") },
    { name: "reconnect_attempts", title: "Attempts to reconnect", asks: true, ...num(0, 50, "(0 is off)", true), ...s("retries") },
    { name: "lock_vault_after_minutes", title: "Lock the vault after minutes without use", asks: true, ...num(0, 1440, "(0 is never)", true), ...s("lockAfter") },
    { name: "lock_vault_on_sleep", title: "Lock the vault when the Mac sleeps", asks: true, ...yes, get: () => !settings.stayOpen, set: (v: boolean) => change("stayOpen", !v) },
    { name: "offer_passwords", title: "Offer vault entries at password prompts", asks: true, ...yes, ...s("offerFill") },
    { name: "offer_to_save_passwords", title: "Offer to save passwords that worked", asks: true, ...yes, ...s("offerSave") },
    ...actions.filter((a) => a.id in usual).map((a): Control => ({
      name: `shortcut:${a.id}`, title: `Shortcut for “${a.title}”`, asks: true, values: 'like "⌥⌘K" or "⌘⇧K"; "" for none',
      get: () => keysOf(a.id),
      read: (v) => {
        if (v === "") return v;
        const keys = typeof v === "string" ? tidy(v) : "";
        if (!keys) return bad('modifiers in the order ⌥⌘⇧ and one key, with ⌘, such as "⌥⌘K"');
        const other = holder(keys), theirs = reserved(keys);
        if (theirs || (other && other !== a.id)) throw new Error(`${keys} is already used by ${theirs ?? actions.find((x) => x.id === other)?.title}`);
        return keys;
      },
      set: (v: string) => setKeys(a.id, v),
    })),
  ];
}

/** "cmd+shift+k", "⇧⌘K" → "⌘⇧K"; "" if it can't be a shortcut. */
export function tidy(v: string): string {
  let t = v.trim().replace(/cmd|command|meta/gi, "⌘").replace(/shift/gi, "⇧").replace(/alt|opt(ion)?/gi, "⌥").replace(/(?<=.)\+(?=.)/g, "").replace(/\s/g, "");
  const key = t.replace(/[⌘⇧⌥]/g, "").toUpperCase().replace("-", "−");
  t = `${t.includes("⌥") ? "⌥" : ""}⌘${t.includes("⇧") && key !== "+" ? "⇧" : ""}${key}`;
  return v.match(/⌘|cmd|command|meta/i) && /^[A-Z0-9,./;'\\[\]`+−↑↓←→]$/.test(key) ? t : "";
}
