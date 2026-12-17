// Which keys an action has: its own, or the ones the user gave it.
import { settings } from "./settings.svelte";

export const usual: Record<string, string> = {
  "new-tab": "⌘T",
  "close-tab": "⌘W",
  "next-tab": "⌘⇧]",
  "prev-tab": "⌘⇧[",
  "find": "⌘F",
  "prev-command": "⌘↑",
  "next-command": "⌘↓",
  "latest": "⌘⇧↓",
  "view": "⌘R",
  "copy-command": "⌘⇧C",
  "copy-output": "⌥⌘C",
  "clear": "⌘⇧K",
  "fill": "⌘⇧L",
  "quick-open": "⌘K",
  "sidebar": "⌘J",
  "connections": "⌥⌘2",
  "vault": "⌥⌘3",
  "new-connection": "⌘N",
  "palette": "⌘⇧P",
  "shortcuts": "⌘/",
  "zoom-in": "⌘+",
  "zoom-out": "⌘−",
  "zoom-reset": "⌘0",
  "vault-lock": "⌘L",
  "settings": "⌘,",
};
export const keysOf = (id: string) => settings.keys[id] ?? usual[id] ?? "";
/** The action that has these keys. */
export const holder = (keys: string) => Object.keys(usual).find((id) => keysOf(id) === keys);
