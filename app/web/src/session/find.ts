// Find works on the records, not the page, because only blocks near the screen are in the page.
import type { Rec } from "./recorder";

export interface Match { rec?: Rec; piece: number; start: number; end: number } // piece -1 is the command; no rec is a live row
export interface Query { text: string; matchCase: boolean; regex: boolean }
const LIMIT = 10_000;

export function pattern(q: Query): RegExp | undefined {
  if (!q.text) return;
  try { return new RegExp(q.regex ? q.text : q.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), q.matchCase ? "g" : "gi"); } catch { return; }
}

export function search(recs: Rec[], liveRows: string[], re: RegExp): Match[] {
  const out: Match[] = [];
  const scan = (text: string, rec: Rec | undefined, piece: number) => {
    re.lastIndex = 0;
    for (let m; out.length < LIMIT && (m = re.exec(text)); ) {
      if (m[0]) out.push({ rec, piece, start: m.index, end: m.index + m[0].length });
      else re.lastIndex++;
    }
  };
  for (const r of recs) {
    scan(r.command, r, -1);
    r.pieces.forEach((p, i) => scan(p.text, r, i));
  }
  liveRows.forEach((t, y) => scan(t, undefined, y));
  return out;
}

/** The part of a drawn element between two offsets into its text. */
export function rangeIn(el: HTMLElement, start: number, end: number): Range | undefined {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
  let at = 0, open = false;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (!open && start < at + n.length) { r.setStart(n, start - at); open = true; }
    if (open && end <= at + n.length) { r.setEnd(n, end - at); return r; }
    at += n.length;
  }
}
