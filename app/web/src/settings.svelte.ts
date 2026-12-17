// Interface settings. They live in the web view's own storage: none of them is worth a file yet.
export interface Settings {
  theme: "system" | "dark" | "light";
  scale: number;
  motion: "system" | "reduced"; // whether things move as they come and go
  keepPrompt: boolean;
  welcomed: boolean; // the first-launch note was dismissed
  font: string; // for commands and output; "" is Geist Mono
  line: number; // line height of commands and output
  contrast: boolean; // more of it
  shell: string; // for local tabs; "" is the login shell
  lines: number; // kept by one tab
  optionIsMeta: boolean;
  askPaste: boolean; // before pasting several lines where they would run at once
  bell: "flash" | "sound" | "off";
  views: "auto" | "offer" | "never"; // whether tables, logs and JSON get their own shape
  hidden: Record<string, boolean>; // kinds of view that are off
  viewMax: number; // MB that are turned into a view without asking
  remote: "ask" | "always" | "never"; // blocks on hosts that have no setting of their own
  retries: number; // reconnects without being asked
  lockAfter: number; // minutes; 0 is never
  stayOpen: boolean; // the vault stays open when the Mac sleeps or its screen locks
  keys: Record<string, string>; // changed shortcuts by action; "" is none
  original: Record<string, boolean>; // programs whose output always stays as printed
  /** Connections whose sessions turn blocks on without asking, by id. */
  blocks: Record<string, boolean>;
  offerFill: boolean; // show vault entries at password prompts
  offerSave: boolean; // offer to keep a password that was typed and worked
  neverSave: Record<string, boolean>; // "ssh me@host": not to be asked about again
  folded: Record<string, boolean>; // folders closed in the sidebar
  lastBackup: number; // when one was last made here; 0 is never
}

const KEY = "relay.settings";
const defaults: Settings = { theme: "system", scale: 1, motion: "system", keepPrompt: false, welcomed: false, font: "", line: 1.5, contrast: false, shell: "", lines: 200_000, optionIsMeta: false, askPaste: true, bell: "flash",
  views: "auto", hidden: {}, viewMax: 20, remote: "ask", retries: 5, lockAfter: 15, stayOpen: false, keys: {}, original: {}, blocks: {}, folded: {}, offerFill: true, offerSave: true, neverSave: {}, lastBackup: 0 };
function load(): Settings {
  try {
    const s = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    if (typeof s.views === "boolean") s.views = s.views ? "auto" : "never"; // as it was kept at first
    return s;
  } catch { return { ...defaults }; }
}

export const settings: Settings = $state(load());
const system = matchMedia("(prefers-color-scheme: light)");
let systemLight = $state(system.matches);
system.addEventListener("change", (e) => { systemLight = e.matches; });

export const isLight = () => (settings.theme === "system" ? systemLight : settings.theme === "light");
export const save = () => localStorage.setItem(KEY, JSON.stringify(settings));

export function zoom(step: number) {
  settings.scale = step ? Math.min(2, Math.max(0.8, Math.round((settings.scale + step * 0.1) * 10) / 10)) : 1;
  save();
}

/** A number typed into a field, kept within what works. */
export const within = (v: string, low: number, high: number, was: number) => { const n = Number(v.replace(/[\s,]/g, "")); return v.trim() && Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : was; };
export const fontFamily = () => (settings.font === "SF Mono" ? "ui-monospace, monospace" : `${settings.font ? `"${settings.font}", ` : ""}"Geist Mono", monospace`);
