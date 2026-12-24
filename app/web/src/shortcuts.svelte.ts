// Which keys an action has: its own, or the ones the user gave it.
import { change, settings } from "./settings.svelte";

export const usual: Record<string, string> = {
  "new-tab": "⌘T",
  "close-tab": "⌘W",
  "next-tab": "⌘⇧]",
  "prev-tab": "⌘⇧[",
  "split-beside": "⌘D",
  "split-below": "⌘⇧D",
  "pane-left": "⌥⌘←",
  "pane-right": "⌥⌘→",
  "pane-up": "⌥⌘↑",
  "pane-down": "⌥⌘↓",
  "find": "⌘F",
  "prev-command": "⌘↑",
  "next-command": "⌘↓",
  "latest": "⌘⇧↓",
  "view": "⌘R",
  "tables": "⌥⌘R",
  "copy-command": "⌘⇧C",
  "copy-output": "⌥⌘C",
  "clear": "⌘⇧K",
  "fill": "⌘⇧L",
  "explain": "⌘E",
  "quick-open": "⌘K",
  "sidebar": "⌘J",
  "assistant": "⌥⌘1",
  "connections": "⌥⌘2",
  "vault": "⌥⌘3",
  "missions": "⌥⌘M",
  "new-connection": "⌘N",
  "palette": "⌘⇧P",
  "shortcuts": "⌘/",
  "zoom-in": "⌘+",
  "zoom-out": "⌘−",
  "zoom-reset": "⌘0",
  "vault-lock": "⌘L",
  "assist-stop": "⌘.",
  "assist-over": "⌘⇧J",
  "settings": "⌘,",
};
export const keysOf = (id: string) => settings.keys[id] ?? usual[id] ?? "";
/** The action that has these keys. */
export const holder = (keys: string) => Object.keys(usual).find((id) => keysOf(id) === keys);
/** Gives an action other keys. What is as usual isn't kept. */
export const setKeys = (id: string, keys: string) => change("keys", Object.fromEntries(Object.entries({ ...settings.keys, [id]: keys }).filter(([k, v]) => v !== usual[k])));
