// Shortcuts as people read them (⌥⌘K) and as the menu in Go takes them (Alt+Cmd+K). No state.
const CODES: Record<string, string> = { Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Minus: "−", Equal: "+", Backquote: "`", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
const NAMES: Record<string, string> = { "↑": "Up", "↓": "Down", "←": "Left", "→": "Right", "+": "Plus", "−": "-" };

export interface Press { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }

/** The shortcut that was pressed, "" while only modifiers are down, or undefined if Relay can't have it. */
export function pressed(e: Press): string | undefined {
  if (/^(Meta|Shift|Alt|Control|CapsLock|Fn)$/.test(e.key)) return "";
  // ⌥ changes the letter that arrives, so then the key's place has to do.
  const letter = !e.altKey && /^[a-z0-9]$/i.test(e.key) ? e.key : /^(?:Key|Digit)(.)$/.exec(e.code)?.[1];
  const key = letter?.toUpperCase() ?? CODES[e.code];
  if (!e.metaKey || e.ctrlKey || !key) return;
  return `${e.altKey ? "⌥" : ""}⌘${e.shiftKey && key !== "+" ? "⇧" : ""}${key}`;
}

export function accelerator(keys: string): string {
  const key = keys.replace(/[⌥⇧⌘]/g, "");
  return `${keys.includes("⌥") ? "Alt+" : ""}${keys.includes("⇧") ? "Shift+" : ""}Cmd+${NAMES[key] ?? key}`;
}

/** What macOS and Relay's own dialogs need. */
const TAKEN: Record<string, string> = { "⌘Q": "Quit", "⌘H": "Hide", "⌥⌘H": "Hide Others", "⌘M": "Minimise", "⌘C": "Copy", "⌘V": "Paste", "⌘X": "Cut", "⌘A": "Select All", "⌘Z": "Undo", "⌘⇧Z": "Redo", "⌘,": "Settings", "⌘[": "Back, in dialogs", "⌥⌘⇧V": "Paste and Match Style" };
export const reserved = (keys: string): string | undefined => TAKEN[keys] ?? (/^⌘[1-9]$/.test(keys) ? `Tab ${keys[1]}` : undefined);
