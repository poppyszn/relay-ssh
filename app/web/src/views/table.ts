// Reads aligned columns, as printed by docker, kubectl, ps and df, and ruled tables, as printed by psql and mysql.
import type { Work } from "./source";

export interface Column { name: string; start: number; end: number; width: number; numeric: boolean }
/** Cells are offsets into the printed line, so copying and colours use the program's own text. */
export interface Table { columns: Column[]; rows: { line: number; cells: [number, number][] }[]; before: number[]; after: number[]; caps: boolean }

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\ud83c-\ud83e]/;
const RULE = /^[\s|+\-=─┼├┤┬┴┌┐└┘│╞═╪╡]*$/;
const isRule = (l: string) => RULE.test(l) && /[-─═=]{2}/.test(l);

export function* table(lines: string[]): Work<Table | undefined> {
  return (yield* ruled(lines)) ?? (yield* processes(lines)) ?? (yield* aligned(lines));
}

function trim(line: string, a: number, b: number): [number, number] {
  b = Math.min(b, line.length); a = Math.min(a, b);
  while (a < b && line.charCodeAt(a) === 32) a++;
  while (b > a && line.charCodeAt(b - 1) === 32) b--;
  return [a, b];
}

/** ps pushes a row to the right when a value outgrows its column, so its rows are split by words instead. */
function* processes(lines: string[]): Work<Table | undefined> {
  if (!/^\s*(USER|UID|PID|PPID|F|S)\s.*\s(COMMAND|CMD|ARGS)\s*$/.test(lines[0] ?? "")) return;
  const names = lines[0].trim().split(/\s+/), n = names.length, t: Table = { columns: names.map((name) => ({ name, start: 0, end: 0, width: 0, numeric: false })), rows: [], before: [], after: [], caps: true };
  for (let y = 1; y < lines.length; y++) {
    const l = lines[y], cells: [number, number][] = [];
    if (!l.trim()) continue;
    for (let x = 0; cells.length < n; ) {
      while (l[x] === " ") x++;
      if (x >= l.length) break;
      const e = cells.length === n - 1 ? -1 : l.indexOf(" ", x), end = e < 0 ? l.length : e;
      cells.push([x, end]);
      x = end;
    }
    if (cells.length < n - 1) return;
    if (cells.length < n) cells.push([l.length, l.length]);
    t.rows.push({ line: y, cells });
    if (y % 500 === 499) yield;
  }
  return t.rows.length ? measured(t, lines) : undefined;
}

function* aligned(lines: string[]): Work<Table | undefined> {
  let top = 0;
  while (top < lines.length && !lines[top].trim()) top++;
  let end = top;
  while (end < lines.length && lines[end].trim()) end++;
  const after: number[] = [];
  for (let i = end; i < lines.length; i++) if (lines[i].trim()) after.push(i);
  if (end - top < 2 || after.length > 12) return;
  const head = lines[top];
  // Columns are separated by positions that are blank in every row, the header included.
  const used = new Uint8Array(4096);
  let far = 0;
  for (let y = top; y < end; y++) {
    const l = lines[y];
    if (l.includes("\t") || WIDE.test(l)) return;
    far = Math.max(far, Math.min(l.length, 4096));
    for (let x = 0; x < l.length && x < 4096; x++) if (l.charCodeAt(x) !== 32) used[x] = 1;
    if (y % 500 === 499) yield;
  }
  const spans: [number, number][] = [];
  for (let x = 0; x < far; x++) if (used[x] && !used[x - 1]) { let e = x; while (e < far && used[e]) e++; spans.push([x, e]); x = e; }
  const inUse = (a: number, b: number) => { for (let y = top + 1; y < end; y++) if (lines[y].slice(a, b).trim()) return true; return false; };
  const cuts: [number, number][] = [];
  for (const [a, b] of spans) {
    const named = head.slice(a, b).trim(), last = cuts.at(-1);
    // Words inside a value line up too ("3 hours ago"), but have no header of their own. And a header
    // of two words can stand over short values: the second word then has nothing under it.
    if (last && (!named || (head.slice(last[1], a) === " " && !inUse(a, b)))) last[1] = b;
    else cuts.push([a, b]);
  }
  if (cuts.length < 2) return;
  yield;
  const starts = cuts.map((c, i) => [i ? c[0] : 0, i + 1 < cuts.length ? cuts[i + 1][0] : Infinity]);
  const names = starts.map(([a, b]) => head.slice(a, b).trim());
  if (names.slice(1).some((n) => !n)) return;
  const t: Table = { columns: names.map((name, i) => ({ name, start: starts[i][0], end: starts[i][1], width: 0, numeric: false })), rows: [], before: [], after, caps: names.every((n) => !/[a-z]/.test(n) && (!n || /[A-Z%#]/.test(n))) };
  for (let y = top + 1; y < end; y++) {
    t.rows.push({ line: y, cells: starts.map(([a, b]) => trim(lines[y], a, b)) });
    if (y % 500 === 499) yield;
  }
  return measured(t, lines);
}

function* ruled(lines: string[]): Work<Table | undefined> {
  const at = lines.slice(0, 200).findIndex((l, i) => isRule(l) && /[|+┼│]/.test(l) && /[|│]/.test(lines[i + 1] ?? "") && (/[|│]/.test(lines[i - 1] ?? "") || /[|│]/.test(lines[i + 1])));
  if (at < 0) return;
  const top = at > 0 && /[|│]/.test(lines[at - 1]) && !isRule(lines[at - 1]) ? at - 1 : at + 1, head = lines[top];
  const cuts = (l: string) => {
    const out: [number, number][] = [], framed = /^\s*[|│]/.test(l);
    let from = framed ? l.search(/[|│]/) + 1 : 0;
    for (let x = from; x <= l.length; x++) if (x === l.length || l[x] === "|" || l[x] === "│") { if (!(framed && x === l.length)) out.push(trim(l, from, x)); from = x + 1; }
    return out;
  };
  const heads = cuts(head);
  if (heads.length < 2) return;
  const t: Table = { columns: heads.map(([a, b]) => ({ name: head.slice(a, b), start: 0, end: 0, width: 0, numeric: false })), rows: [], before: [], after: [], caps: true };
  for (let y = 0; y < top; y++) if (lines[y].trim() && !isRule(lines[y])) t.before.push(y);
  let y = top + 1;
  for (; y < lines.length; y++) {
    if (isRule(lines[y])) continue;
    const cells = cuts(lines[y]);
    if (cells.length !== heads.length) break; // a value with a line break or a bar in it, or the end
    t.rows.push({ line: y, cells });
    if (y % 500 === 499) yield;
  }
  for (; y < lines.length; y++) if (lines[y].trim()) t.after.push(y);
  return t.rows.length && t.after.length <= 12 ? measured(t, lines) : undefined;
}

function measured(t: Table, lines: string[]) {
  t.columns.forEach((c, i) => {
    let seen = 0, numbers = 0;
    c.width = c.name.length;
    for (const r of t.rows) {
      const [a, b] = r.cells[i];
      c.width = Math.max(c.width, b - a);
      if (b > a) { seen++; if (numbers === seen - 1 && amount(lines[r.line].slice(a, b)) !== undefined) numbers++; }
    }
    c.numeric = seen > 0 && numbers === seen;
  });
  return t;
}

const SIZE: Record<string, number> = { "": 1, B: 1, K: 1e3, KB: 1e3, KI: 1024, KIB: 1024, M: 1e6, MB: 1e6, MI: 1024 ** 2, MIB: 1024 ** 2, G: 1e9, GB: 1e9, GI: 1024 ** 3, GIB: 1024 ** 3, T: 1e12, TB: 1e12, TI: 1024 ** 4, TIB: 1024 ** 4, "%": 1, BI: 1 };
const SPAN: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 };
const WORDS: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };

/** What a value amounts to, for sorting: plain numbers, sizes, percentages, times and ages. */
export function amount(v: string): number | undefined {
  let m = /^([+-]?[\d,]*\.?\d+)\s?([KMGT]?i?B?|Bi|%)$/i.exec(v);
  if (m) {
    const unit = SIZE[m[2].toUpperCase()], n = Number(m[1].replace(/,/g, ""));
    // A lone "m" is minutes in some programs and mega in others. An age has no fraction.
    if (m[2] === "m") return n * 60;
    return unit && !Number.isNaN(n) ? n * unit : undefined;
  }
  if (/^(\d+[ywdhms])+$/.test(v)) return [...v.matchAll(/(\d+)([ywdhms])/g)].reduce((n, p) => n + +p[1] * SPAN[p[2]], 0);
  if (/^(\d+-)?(\d+:)+\d+(\.\d+)?$/.test(v)) { const [d, c] = v.includes("-") ? v.split("-") : ["0", v]; return +d * 86400 + c.split(":").reduce((n, p) => n * 60 + +p, 0); }
  m = /^(\d+)\/(\d+)$/.exec(v);
  if (m) return +m[1] + +m[2] / 1e6;
}
/** The same for a value with words around it, such as "Up 3 hours (healthy)" or "41 (3m ago)". */
function loose(v: string): number | undefined {
  const n = amount(v);
  if (n !== undefined) return n;
  const m = /^(?:Up |Exited \(\d+\) |About |Less than )*(an?|\d+) (second|minute|hour|day|week|month|year)s?\b/i.exec(v);
  if (m) return (/^\d/.test(m[1]) ? +m[1] : 1) * WORDS[m[2].toLowerCase()];
  const p = /^(\S+) \(.*\)$/.exec(v);
  return p ? amount(p[1]) : undefined;
}

const words = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export function sorted(t: Table, lines: string[], column: number, down: boolean): number[] {
  const text = t.rows.map((r) => lines[r.line].slice(...r.cells[column]));
  const n = text.map(loose), all = text.every((v, i) => !v || n[i] !== undefined), sign = down ? -1 : 1;
  return t.rows.map((_, i) => i).sort((a, b) => {
    if (!text[a] !== !text[b]) return text[a] ? -1 : 1; // empty cells last, either way
    return sign * (all ? n[a]! - n[b]! : words.compare(text[a], text[b])) || a - b;
  });
}
