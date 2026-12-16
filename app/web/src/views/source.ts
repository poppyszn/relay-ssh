// A finished command's output as lines, with the colours the program gave it. Views read it and never change it.
import { STYLES, type Piece } from "../session/harvest";

export interface Seg { text: string; css: string }

export class Source {
  lines: string[] = [];
  private from: number[] = []; // first line of each piece
  private at: number[][] = []; // where each line starts in its piece

  private pieces: Piece[] = [];

  constructor(pieces: Piece[]) { for (const p of pieces) this.add(p); }

  add(p: Piece) {
    this.pieces.push(p);
    this.from.push(this.lines.length);
    const at: number[] = [];
    let a = 0;
    for (const l of p.text.split("\n")) { this.lines.push(l); at.push(a); a += l.length + 1; }
    this.at.push(at);
  }

  /** Part of a line, cut where its colour changes. */
  segs(line: number, start = 0, end = this.lines[line].length): Seg[] {
    const text = this.lines[line];
    let lo = 0, hi = this.from.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.from[m] <= line) lo = m; else hi = m - 1; }
    const runs = this.pieces[lo].runs, base = this.at[lo][line - this.from[lo]], out: Seg[] = [];
    let i = 0, j = runs.length / 3, at = start;
    while (i < j) { const m = (i + j) >> 1; if (runs[m * 3 + 1] <= base + start) i = m + 1; else j = m; }
    for (i *= 3; i < runs.length && runs[i] < base + end; i += 3) {
      const a = Math.max(start, runs[i] - base), b = Math.min(end, runs[i + 1] - base);
      if (a > at) out.push({ text: text.slice(at, a), css: "" });
      if (b > a) out.push({ text: text.slice(a, b), css: STYLES[runs[i + 2]] });
      at = Math.max(at, b);
    }
    if (at < end) out.push({ text: text.slice(at, end), css: "" });
    return out;
  }
}

/** Parsers yield now and then, so a long one can be spread over several frames. */
export type Work<T> = Generator<void, T, void>;

const SLICE_MS = 8;
/** Runs work at once when it is short. Otherwise it continues between frames, and `done` comes later. */
export function drive<T>(work: Work<T>, done: (r: T | undefined) => void, stopped: () => boolean = () => false) {
  const slice = () => {
    const stop = performance.now() + SLICE_MS;
    try {
      for (;;) { const s = work.next(); if (s.done) { done(s.value); return true; } if (performance.now() > stop) return false; }
    } catch { done(undefined); return true; } // a view that can't be built leaves the original in place
  };
  if (slice()) return;
  const ch = new MessageChannel();
  ch.port1.onmessage = () => { if (stopped() || slice()) ch.port1.close(); else ch.port2.postMessage(0); };
  ch.port2.postMessage(0);
}
export function finish<T>(work: Work<T>): T { for (;;) { const s = work.next(); if (s.done) return s.value; } }
