// How the panes of a split tab lie: a tree of halves with a session's id at each end. No state, nothing drawn.
export type Side = "left" | "right" | "top" | "bottom";
export interface Split { dir: "row" | "column"; at: number; a: Node; b: Node } // `at` is the share `a` has
export type Node = number | Split;
/** Shares of the window: 0 to 1. */
export interface Area { x: number; y: number; w: number; h: number }
/** The line between two halves. `path` leads to its split: "a" and "b" from the top. */
export interface Edge { path: string; dir: Split["dir"]; at: number; area: Area }

const LEAST = 0.1, whole: Area = { x: 0, y: 0, w: 1, h: 1 };
const within = (at: number) => Math.min(1 - LEAST, Math.max(LEAST, at));

export const leaves = (n: Node): number[] => (typeof n === "number" ? [n] : [...leaves(n.a), ...leaves(n.b)]);

/** Halves the pane `beside`, and puts `add` on that side of it. */
export function put(n: Node, beside: number, add: Node, side: Side): Node {
  if (typeof n !== "number") return { ...n, a: put(n.a, beside, add, side), b: put(n.b, beside, add, side) };
  if (n !== beside) return n;
  const first = side === "left" || side === "top";
  return { dir: side === "left" || side === "right" ? "row" : "column", at: 0.5, a: first ? add : n, b: first ? n : add };
}

/** Gives every pane another id. One that gets none goes, and its neighbour takes the room. */
export function rename(n: Node, to: (id: number) => number | undefined): Node | undefined {
  if (typeof n === "number") return to(n);
  const a = rename(n.a, to), b = rename(n.b, to);
  return a === undefined ? b : b === undefined ? a : { ...n, a, b };
}
export const without = (n: Node, id: number) => rename(n, (x) => (x === id ? undefined : x));

const halves = (n: Split, r: Area): [Area, Area] => n.dir === "row"
  ? [{ ...r, w: r.w * n.at }, { ...r, x: r.x + r.w * n.at, w: r.w * (1 - n.at) }]
  : [{ ...r, h: r.h * n.at }, { ...r, y: r.y + r.h * n.at, h: r.h * (1 - n.at) }];

export function areas(n: Node, r = whole, out = new Map<number, Area>()): Map<number, Area> {
  if (typeof n === "number") return out.set(n, r);
  const [a, b] = halves(n, r);
  return areas(n.b, b, areas(n.a, a, out));
}
export function edges(n: Node, r = whole, path = ""): Edge[] {
  if (typeof n === "number") return [];
  const [a, b] = halves(n, r);
  return [{ path, dir: n.dir, at: n.at, area: r }, ...edges(n.a, a, path + "a"), ...edges(n.b, b, path + "b")];
}
export function resize(n: Node, path: string, at: number): Node {
  if (typeof n === "number") return n;
  if (!path) return { ...n, at: within(at) };
  return path[0] === "a" ? { ...n, a: resize(n.a, path.slice(1), at) } : { ...n, b: resize(n.b, path.slice(1), at) };
}

/** The pane next to this one on that side: the one that shares the most of its edge. */
export function toward(n: Node, id: number, side: Side): number | undefined {
  const all = areas(n), me = all.get(id);
  if (!me) return;
  let best: number | undefined, most = 1e-6;
  for (const [other, r] of all) {
    const gap = side === "left" ? me.x - r.x - r.w : side === "right" ? r.x - me.x - me.w : side === "top" ? me.y - r.y - r.h : r.y - me.y - me.h;
    if (other === id || Math.abs(gap) > 1e-6) continue;
    const row = side === "left" || side === "right", shared = row ? Math.min(me.y + me.h, r.y + r.h) - Math.max(me.y, r.y) : Math.min(me.x + me.w, r.x + r.w) - Math.max(me.x, r.x);
    if (shared > most) { most = shared; best = other; }
  }
  return best;
}

/** The side of a pane a pointer is nearest to; x and y are shares of the pane. */
export const nearest = (x: number, y: number): Side => ([["left", x], ["right", 1 - x], ["top", y], ["bottom", 1 - y]] as [Side, number][]).reduce((m, s) => (s[1] < m[1] ? s : m))[0];

/** Reads trees that were written down, each pane in one place only. What isn't one is left out. */
export function read(x: unknown): Node[] {
  const seen = new Set<number>();
  const node = (n: any, deep = 0): Node | undefined => {
    if (Number.isInteger(n) && n >= 0) return seen.has(n) ? undefined : (seen.add(n), n);
    if (!n || typeof n !== "object" || deep > 20 || !["row", "column"].includes(n.dir)) return;
    const a = node(n.a, deep + 1), b = node(n.b, deep + 1);
    return a === undefined ? b : b === undefined ? a : { dir: n.dir, at: within(typeof n.at === "number" && isFinite(n.at) ? n.at : 0.5), a, b };
  };
  return Array.isArray(x) ? x.slice(0, 100).map((n) => node(n)).filter((n) => n !== undefined) : [];
}
