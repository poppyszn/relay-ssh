// Reads JSON into flat arrays of offsets. The text itself is kept, so 108.00 stays 108.00, long numbers keep
// their digits, and a key that appears twice appears twice.
import type { Work } from "./source";

export const enum Kind { Object, Array, String, Number, Word }

export class Tree {
  kind: Kind[] = []; depth: number[] = []; parent: number[] = [];
  keyFrom: number[] = []; keyTo: number[] = []; from: number[] = []; to: number[] = [];
  count: number[] = []; // children
  last: number[] = []; // the last node inside it
  place: number[] = []; // its position among its siblings
  roots = 0;
  deepest = 0;
  constructor(public text: string) {}
  get size() { return this.kind.length; }
  box(n: number) { return this.kind[n] <= Kind.Array; }
  key(n: number) { return this.text.slice(this.keyFrom[n], this.keyTo[n]); }
  value(n: number) { return this.text.slice(this.from[n], this.to[n]); }

  /** Where a value is, in jq's syntax. */
  path(n: number): string {
    const parts: string[] = [];
    for (; this.parent[n] >= 0; n = this.parent[n]) {
      if (this.kind[this.parent[n]] === Kind.Array) { parts.unshift(`[${this.place[n]}]`); continue; }
      const key = this.key(n), bare = key.slice(1, -1);
      parts.unshift(/^[A-Za-z_]\w*$/.test(bare) ? `.${bare}` : `[${key}]`);
    }
    const path = parts.join("");
    return path.startsWith(".") ? path : `.${path}`;
  }

  /** What to copy: a string without its quotes, anything else as printed. */
  copy(n: number): string {
    if (this.kind[n] === Kind.String) try { return JSON.parse(this.value(n)); } catch { /* as printed */ }
    return this.value(n);
  }
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y, WORD = /true|false|null/y, STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;

/** One document, or several after one another. Undefined when any of it isn't JSON. */
export function* parse(text: string): Work<Tree | undefined> {
  const t = new Tree(text), open: number[] = [];
  let i = 0, want: "value" | "key" | "comma" | "root" = "root", first = false, keyFrom = 0, keyTo = 0;
  const skip = () => { for (let c; (c = text.charCodeAt(i)) === 32 || c === 10 || c === 13 || c === 9; ) i++; };
  const match = (re: RegExp) => { re.lastIndex = i; const m = re.exec(text); if (!m) return false; i = re.lastIndex; return true; };
  for (let steps = 0; ; steps++) {
    if (steps % 5000 === 4999) yield;
    skip();
    if (i >= text.length) return want === "root" && t.roots ? t : undefined;
    const c = text[i], up = open.at(-1);
    if (up !== undefined && c === (t.kind[up] === Kind.Object ? "}" : "]") && (want === "comma" || first)) {
      i++; open.pop();
      t.to[up] = i; t.last[up] = t.size - 1;
      want = open.length ? "comma" : "root"; first = false;
      continue;
    }
    if (want === "comma") { if (c !== ",") return; i++; want = t.kind[up!] === Kind.Object ? "key" : "value"; first = false; continue; }
    if (want === "key") {
      keyFrom = i;
      if (!match(STRING)) return;
      keyTo = i;
      skip();
      if (text[i++] !== ":") return;
      want = "value"; first = false;
      continue;
    }
    const kind = c === "{" ? Kind.Object : c === "[" ? Kind.Array : c === '"' ? Kind.String : /[-\d]/.test(c) ? Kind.Number : Kind.Word, n = t.size;
    if (up === undefined && kind > Kind.Array) return; // a lone word or number is just text
    t.kind.push(kind); t.depth.push(open.length); t.parent.push(up ?? -1); t.count.push(0); t.last.push(n);
    t.keyFrom.push(keyFrom); t.keyTo.push(keyTo); t.from.push(i); t.to.push(i);
    t.place.push(up === undefined ? t.roots++ : t.count[up]++);
    if (open.length > t.deepest) t.deepest = open.length;
    keyFrom = keyTo = 0;
    if (kind <= Kind.Array) { i++; open.push(n); want = kind === Kind.Object ? "key" : "value"; first = true; continue; }
    if (!match(kind === Kind.String ? STRING : kind === Kind.Number ? NUMBER : WORD)) return;
    t.to[n] = i;
    want = open.length ? "comma" : "root"; first = false;
  }
}

/** Rows on screen: 2n opens or is node n, 2n+1 closes it. */
export function rows(t: Tree, closed: Set<number>): number[] {
  const out: number[] = [], ends: number[] = [];
  for (let n = 0; n < t.size; n++) {
    while (ends.length && t.last[ends.at(-1)!] < n) out.push(ends.pop()! * 2 + 1);
    out.push(n * 2);
    if (!t.box(n) || !t.count[n]) continue;
    if (closed.has(n)) n = t.last[n]; else ends.push(n);
  }
  while (ends.length) out.push(ends.pop()! * 2 + 1);
  return out;
}

/** What starts closed: nothing in a short document, and in a long one everything past the first level. */
export function closedAtFirst(t: Tree): Set<number> {
  const out = new Set<number>();
  if (t.size > 80) for (let n = 0; n < t.size; n++) if (t.box(n) && t.count[n] && (t.depth[n] > 1 || (t.depth[n] === 1 && t.last[n] - n > 20))) out.add(n);
  return out;
}

// --- YAML -------------------------------------------------------------------------------------------
// An outline, not a parser: every line is shown as printed, and indentation says what folds.

export interface Outline { lines: string[]; last: number[]; indent: number[]; documents: number }

export function* outline(lines: string[]): Work<Outline | undefined> {
  const n = lines.length, last = Array.from({ length: n }, (_, i) => i), indent = lines.map((l) => l.search(/\S/)), open: number[] = [];
  let block = -1, keys = 0, documents = 1;
  for (let i = 0; i < n; i++) {
    const l = lines[i], d = indent[i];
    if (d < 0) continue;
    if (block >= 0 && d > block) continue; // inside a | or > text
    block = -1;
    if (/^---/.test(l)) { if (i) documents++; }
    else if (/^\s*(- )*\s*("[^"]*"|'[^']*'|[^\s#:'"{[][^:]*):( |$)/.test(l)) keys++;
    else if (!/^\s*(#|- |-$|[}\]])/.test(l)) return; // some other text
    if (/[|>][+-]?\d?\s*$/.test(l) && /:\s|^\s*- /.test(l)) block = d;
    if (i % 1000 === 999) yield;
  }
  if (keys < 2) return;
  for (let i = 0; i < n; i++) {
    const d = indent[i];
    if (d < 0) continue;
    while (open.length) {
      const o = open.at(-1)!, item = /^\s*- ?/.test(lines[i]) && d === indent[o] && !/^\s*-/.test(lines[o]) && /:\s*$/.test(lines[o]);
      if ((d > indent[o] || item) && !/^---/.test(lines[i])) break;
      open.pop();
    }
    for (const o of open) last[o] = i;
    open.push(i);
  }
  return { lines, last, indent, documents };
}
