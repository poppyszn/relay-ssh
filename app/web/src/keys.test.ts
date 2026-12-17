import { expect, test } from "vitest";
import { accelerator, pressed, reserved, type Press } from "./keys";

const press = (key: string, code: string, mods = ""): Press => ({ key, code, metaKey: mods.includes("m"), ctrlKey: mods.includes("c"), altKey: mods.includes("a"), shiftKey: mods.includes("s") });

test("a press becomes a shortcut, by its letter or its place", () => {
  expect(pressed(press("k", "KeyK", "m"))).toBe("⌘K");
  expect(pressed(press("K", "KeyK", "ms"))).toBe("⌘⇧K");
  expect(pressed(press("˚", "KeyK", "ma"))).toBe("⌥⌘K");
  expect(pressed(press("a", "KeyQ", "m"))).toBe("⌘A"); // a French keyboard
  expect(pressed(press("}", "BracketRight", "ms"))).toBe("⌘⇧]");
  expect(pressed(press("ArrowUp", "ArrowUp", "m"))).toBe("⌘↑");
  expect(pressed(press("+", "Equal", "ms"))).toBe("⌘+");
  expect(pressed(press("Meta", "MetaLeft", "m"))).toBe("");
});
test("what the shell needs can't be taken", () => {
  for (const p of [press("k", "KeyK"), press("c", "KeyC", "c"), press("k", "KeyK", "mc"), press("Tab", "Tab", "m"), press("ArrowUp", "ArrowUp"), press("Enter", "Enter", "m")]) expect(pressed(p)).toBeUndefined();
  expect([reserved("⌘C"), reserved("⌘3"), reserved("⌘K")]).toEqual(["Copy", "Tab 3", undefined]);
});
test("shortcuts get the menu's names", () => {
  expect(["⌥⌘2", "⌘⇧↓", "⌘+", "⌘−", "⌘/"].map(accelerator)).toEqual(["Alt+Cmd+2", "Shift+Cmd+Down", "Cmd+Plus", "Cmd+-", "Cmd+/"]);
});
