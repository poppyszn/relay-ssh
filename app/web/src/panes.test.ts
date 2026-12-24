import { expect, test } from "vitest";
import { areas, edges, leaves, nearest, put, read, rename, resize, toward, without, type Node } from "./panes";

// 1 | 2
//   | 3 | 4
const three = put(put(1, 1, 2, "right"), 2, 3, "bottom"), four = put(three, 3, 4, "right");

test("a pane is halved on the side that was asked for", () => {
  expect(put(1, 1, 2, "right")).toEqual({ dir: "row", at: 0.5, a: 1, b: 2 });
  expect(put(1, 1, 2, "left")).toEqual({ dir: "row", at: 0.5, a: 2, b: 1 });
  expect(put(1, 1, 2, "top")).toEqual({ dir: "column", at: 0.5, a: 2, b: 1 });
  expect(leaves(four)).toEqual([1, 2, 3, 4]);
  expect(put(1, 9, 2, "right")).toBe(1);
  expect(leaves(put(1, 1, put(5, 5, 6, "top"), "right"))).toEqual([1, 6, 5]);
});

test("areas fill the window, and a line can be moved", () => {
  expect(Object.fromEntries(areas(four))).toEqual({ 1: { x: 0, y: 0, w: 0.5, h: 1 }, 2: { x: 0.5, y: 0, w: 0.5, h: 0.5 }, 3: { x: 0.5, y: 0.5, w: 0.25, h: 0.5 }, 4: { x: 0.75, y: 0.5, w: 0.25, h: 0.5 } });
  expect(edges(four).map((e) => [e.path, e.dir])).toEqual([["", "row"], ["b", "column"], ["bb", "row"]]);
  expect(areas(resize(four, "bb", 0.2)).get(3)!.w).toBeCloseTo(0.1);
  expect(areas(resize(four, "", 0)).get(1)!.w).toBe(0.1);
  expect(areas(resize(four, "", 7)).get(1)!.w).toBe(0.9);
});

test("a pane that goes leaves its room to its neighbour", () => {
  expect(without(four, 1)).toEqual({ dir: "column", at: 0.5, a: 2, b: { dir: "row", at: 0.5, a: 3, b: 4 } });
  expect(leaves(without(four, 3)!)).toEqual([1, 2, 4]);
  expect(without(1, 1)).toBeUndefined();
  expect(leaves(rename(four, (n) => (n === 2 ? undefined : n * 10))!)).toEqual([10, 30, 40]);
});

test("the neighbour on a side", () => {
  expect([toward(four, 1, "right"), toward(four, 2, "bottom"), toward(four, 4, "left"), toward(four, 4, "top"), toward(four, 3, "left")]).toEqual([2, 3, 3, 2, 1]);
  expect([toward(four, 1, "left"), toward(four, 1, "top"), toward(four, 9, "top"), toward(1, 1, "right")]).toEqual([undefined, undefined, undefined, undefined]);
});

test("the nearest side to a pointer", () => {
  expect([nearest(0.1, 0.5), nearest(0.9, 0.5), nearest(0.5, 0.1), nearest(0.5, 0.95)]).toEqual(["left", "right", "top", "bottom"]);
});

test("trees that were written down are read with care", () => {
  expect(read([four, 7])).toEqual([four, 7]);
  expect(read([{ dir: "row", at: 0.5, a: 1, b: 1 }])).toEqual([1]);
  expect(read([{ dir: "row", at: "x", a: 1, b: 2 }, { dir: "up", a: 3, b: 4 }, { dir: "row", at: 0.5, a: null, b: 5 }])).toEqual([{ dir: "row", at: 0.5, a: 1, b: 2 }, 5]);
  let deep: any = 1; for (let i = 0; i < 1000; i++) deep = { dir: "row", at: 0.5, a: deep, b: null };
  for (const bad of [null, "x", {}, [null], [-1], [1.5], [deep]]) expect(read(bad)).toEqual([] as Node[]);
});
