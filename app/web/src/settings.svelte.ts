// Interface settings. They live in the web view's own storage: none of them is worth a file yet.
export interface Settings {
  theme: "system" | "dark" | "light";
  scale: number;
  keepPrompt: boolean;
  welcomed: boolean; // the first-launch note was dismissed
  views: boolean; // show tables, logs and JSON in their own shape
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
const defaults: Settings = { theme: "system", scale: 1, keepPrompt: false, welcomed: false, views: true, original: {}, blocks: {}, folded: {}, offerFill: true, offerSave: true, neverSave: {}, lastBackup: 0 };
function load(): Settings {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return { ...defaults }; }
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
