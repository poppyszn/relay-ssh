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
  tabsBack: boolean; // the tabs of last time open again
  shell: string; // for local tabs; "" is the login shell
  lines: number; // kept by one tab
  suggest: boolean; // show the rest of an earlier command while typing
  optionIsMeta: boolean;
  askPaste: boolean; // before pasting several lines where they would run at once
  bell: "flash" | "sound" | "off";
  notify: boolean; // tell me when a long command finishes or fails in another tab
  notifySound: boolean; // play a quiet tone with notifications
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
  share: { host: boolean; last: boolean; earlier: boolean }; // what goes to the assistant with a message
  readAsk: boolean; // the assistant asks before commands that only read, too
  agy: "" | "relay" | "own"; // how Antigravity starts in a tab; "" asks
  agent: Helper; // the assistant's, for the next conversation
  connected: Partial<Record<Helper, boolean>>; // the agents the user said yes to
  model: Record<Helper, string>; // "" is what the agent itself would take
  lastBackup: number; // when one was last made here; 0 is never
  menuBar: boolean; // Reid in the Mac's menu bar, with what is running
  reid: boolean; // the bar at the bottom, with Reid in it
  reidSay: boolean; // he shows a line now and then
  reidQuote: boolean; // a quote, once in the morning
  reidIdle: boolean; // idle scenes when nothing happens
  reidStatus: boolean; // connections on the right of the bar
  quoteDay: string; // the day the quote was last shown
}

/** The agents that can be the assistant: they can do without tools of their own. */
export type Helper = "claude" | "antigravity";
export const helpers: Helper[] = ["claude", "antigravity"];

const KEY = "relay.settings";
const defaults: Settings = { theme: "system", scale: 1, motion: "system", keepPrompt: false, welcomed: false, font: "", line: 1.5, contrast: false, tabsBack: true, shell: "", lines: 200_000, suggest: true, optionIsMeta: false, askPaste: true, bell: "flash", notify: true, notifySound: true,
  views: "auto", hidden: {}, viewMax: 20, remote: "ask", retries: 5, lockAfter: 15, stayOpen: false, keys: {}, original: {}, blocks: {}, folded: {}, offerFill: true, offerSave: true, neverSave: {}, share: { host: true, last: true, earlier: false }, readAsk: false, agy: "", agent: "claude", connected: {}, model: { claude: "", antigravity: "" }, lastBackup: 0,
  menuBar: true, reid: true, reidSay: true, reidQuote: true, reidIdle: true, reidStatus: true, quoteDay: "" };
function load(): Settings {
  try {
    const s = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    if (typeof s.views === "boolean") s.views = s.views ? "auto" : "never"; // as it was kept at first
    if (typeof s.connected === "boolean") s.connected = s.connected ? { claude: true } : {};
    if (typeof s.model === "string") s.model = { ...defaults.model, claude: s.model };
    return s;
  } catch { return { ...defaults }; }
}

export const settings: Settings = $state(load());
const system = matchMedia("(prefers-color-scheme: light)");
let systemLight = $state(system.matches);
system.addEventListener("change", (e) => { systemLight = e.matches; });

export const isLight = () => (settings.theme === "system" ? systemLight : settings.theme === "light");
export const save = () => { localStorage.setItem(KEY, JSON.stringify(settings)); go.keep(); };

/** Changes one setting and keeps it. Go hears about the ones it acts on. */
export const go = { hear: () => {}, keep: () => {} };
export function change<K extends keyof Settings>(key: K, value: Settings[K]) {
  settings[key] = value;
  save();
  if (key === "lockAfter" || key === "stayOpen" || key === "keys") go.hear();
}

// A font the page can use is wider or narrower than both stand-ins.
let found: string[] | undefined;
export const fonts = () => (found ??= ["SF Mono", ...["Menlo", "Monaco", "Andale Mono", "Cascadia Code", "Courier New", "Fira Code", "FiraCode Nerd Font", "Hack", "Hack Nerd Font", "IBM Plex Mono", "Inconsolata", "Iosevka", "JetBrains Mono", "JetBrainsMono Nerd Font", "MesloLGS NF", "Source Code Pro"].filter((f) => {
  const c = document.createElement("canvas").getContext("2d")!, width = (font: string) => { c.font = `40px ${font}`; return c.measureText("mmwil10@").width; };
  return ["serif", "sans-serif"].every((s) => width(`"${f}", ${s}`) !== width(s));
})]);

export function zoom(step: number) {
  settings.scale = step ? Math.min(2, Math.max(0.8, Math.round((settings.scale + step * 0.1) * 10) / 10)) : 1;
  save();
}

/** A number typed into a field, kept within what works. */
export const within = (v: string, low: number, high: number, was: number) => { const n = Number(v.replace(/[\s,]/g, "")); return v.trim() && Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : was; };
export const fontFamily = () => (settings.font === "SF Mono" ? "ui-monospace, monospace" : `${settings.font ? `"${settings.font}", ` : ""}"Geist Mono", monospace`);
