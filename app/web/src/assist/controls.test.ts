import { beforeEach, expect, test, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {} }), localStorage: { getItem: () => null, setItem() {} },
    document: { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 1 }) }) }) } });
});
const { controls, given, tidy } = await import("./controls");
const { settings } = await import("../settings.svelte");

const all = controls([{ id: "new-tab", title: "New tab" }, { id: "find", title: "Find" }, { id: "quit", title: "Quit" }]);
const of = (name: string) => all.find((c) => c.name === name)!;
beforeEach(() => { settings.keys = {}; });

test("every setting reads back what it is set to", () => {
  for (const c of all) { const v = c.get(); expect(c.read(v), c.name).toEqual(v); c.set(v); expect(c.get(), c.name).toEqual(v); }
  of("theme").set(of("theme").read("light"));
  expect(settings.theme).toBe("light");
  of("text_size").set(of("text_size").read(16));
  expect(of("text_size").get()).toBe(16);
  of("lock_vault_on_sleep").set(false);
  expect(settings.stayOpen).toBe(true);
});

test("wrong values are refused with the right ones", () => {
  for (const [name, v] of [["theme", "pink"], ["theme", 1], ["text_size", 99], ["text_size", "13"], ["bell", true], ["more_contrast", "yes"], ["lock_vault_after_minutes", 1.5], ["views_off", ["nope"]], ["terminal_font", "Comic Sans"], ["shortcut:find", "K"]] as const)
    expect(() => of(name).read(v), `${name} ${v}`).toThrow(/Possible/);
});

test("what matters for safety asks, and its own limits aren't there", () => {
  expect(all.filter((c) => !c.asks).map((c) => c.name)).toEqual(["theme", "text_size", "line_height", "terminal_font", "motion", "more_contrast", "bell", "views", "views_off", "views_up_to_mb", "keep_my_prompt", "command_suggestions", "option_is_meta"]);
  expect(all.filter((c) => /read|share|approv|assist|model/i.test(c.name))).toEqual([]);
});

test("shortcuts", () => {
  expect(["cmd+shift+k", "⇧⌘K", "Option+Cmd+k", "⌘⇧+", "K", "ctrl+k", "⌘KK"].map(tidy)).toEqual(["⌘⇧K", "⌘⇧K", "⌥⌘K", "⌘+", "", "", ""]);
  expect(() => of("shortcut:find").read("⌘T")).toThrow("New tab");
  expect(() => of("shortcut:find").read("⌘Q")).toThrow("Quit");
  of("shortcut:find").set(of("shortcut:find").read("⌥⌘F"));
  expect(settings.keys).toEqual({ find: "⌥⌘F" });
});

test("a value may come as text", () => {
  expect(given(of("theme"), "light")).toBe("light");
  expect(given(of("bell"), "off")).toBe("off");
  expect(given(of("lock_vault_after_minutes"), "14")).toBe(14);
  expect(given(of("more_contrast"), "true")).toBe(true);
  expect(given(of("views_off"), "[\"json\"]")).toEqual(["json"]);
  expect(() => given(of("more_contrast"), "perhaps")).toThrow("true or false");
  expect(() => given(of("lock_vault_after_minutes"), "9999")).toThrow("0 to 1440");
});
