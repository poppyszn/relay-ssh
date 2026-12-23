import { expect, test, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {} }));
const { taken } = await import("./portable");

test("settings from a backup are checked one by one, and never loosen what protects", () => {
  const got = taken({ theme: "dark", scale: 1.2, line: 99, views: "sideways", hidden: { log: true, json: 3 }, keys: { find: "⌘⇧G", nonsense: "⌘G", clear: "rm" }, reid: false,
    readAsk: true, stayOpen: true, connected: { claude: true }, shell: "/tmp/x", remote: "always", askPaste: false, other: 1 });
  expect(got).toEqual({ theme: "dark", scale: 1.2, hidden: { log: true }, keys: { find: "⌘⇧G" }, reid: false });
  for (const bad of [null, "x", [1], 3]) expect(taken(bad)).toEqual({});
});
