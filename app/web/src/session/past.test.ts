import { expect, test } from "vitest";
import { tabsFrom } from "./past";

test("tabs come back in their order, those that run and those that don't", () => {
  const layout = { active: 2, tabs: [{ id: "a", kind: "local", cwd: "~/x" }, { id: "b", kind: "saved", conn: "c1", cwd: "~" }, { kind: "host", host: "box" }, { id: "s", kind: "signin", conn: "c1" }, { kind: "nonsense" }, null] };
  const got = tabsFrom([{ id: "a", tab: { kind: "local" } }, { id: "z", tab: { kind: "host", host: "far" } }, { id: "y", tab: null }], layout);
  expect(got.tabs).toEqual([
    { id: "a", kind: "local", cwd: "~/x", live: true }, { id: "b", kind: "saved", conn: "c1", cwd: "~", live: false }, { kind: "host", host: "box", live: false },
    { id: "z", kind: "host", host: "far", live: true }, { id: "y", kind: "local", live: true },
  ]);
  expect(got.active).toBe(2);
  for (const bad of [null, 3, { tabs: 4 }, { active: "x", tabs: [] }]) expect(tabsFrom([], bad)).toEqual({ tabs: [], active: 0, splits: [] });
});

test("panes come back beside each other, without the ones that don't", () => {
  const split = (a: unknown, b: unknown) => ({ dir: "row", at: 0.4, a, b });
  const layout = { active: 3, tabs: [{ kind: "local" }, { kind: "signin", conn: "c1" }, { kind: "host", host: "box" }, { kind: "local", cwd: "~" }], splits: [split(0, split(1, 3)), split(2, 9)] };
  expect(tabsFrom([], layout)).toMatchObject({ active: 2, splits: [split(0, 2)] });
});
