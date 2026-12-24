// Reads what a running command prints, each line once, a little at a time and only after the terminal has drawn it.
// It counts what matters and says where the errors are. It never changes or holds back anything: if it falls behind
// it catches up later, and what left the terminal before it was read is said to be missing.
import type { IMarker, Terminal } from "@xterm/xterm";
import { LISTEN_LINE } from "../views/read/read";
import { lineTone, scanTokens, type LineTone } from "../views/read/tokens";
import type { Recorder } from "./recorder";

export interface Fact { key: string; text: string; tone: LineTone; jump?: boolean }

const MARKS = 500, LONG = 2000;
/** Most lines hold none of these, and need no closer look. */
const WORTH = /fail|err|warn|panic|fatal|deprecated|pass|\bok\b|done|success|ready|skip|pending|ignored|[✓✔✗✘✖⚠↓]|\d\/\d|https?:|:\d{2,5}\b/i;
const TESTS = /\b(tests?|vitest|jest|pytest|rspec|mocha|playwright|phpunit|ctest)\b/i;
type Counted = Exclude<LineTone, "neutral">;

export class Reader {
  counts: Record<Counted, number> = { ok: 0, err: 0, warn: 0, skip: 0 };
  address = "";
  private marks: IMarker[] = []; // where the first errors are; they move with the text
  private hits: { row: number; tone: Counted; mark?: IMarker }[] = [];
  private step?: { at: number; of: number; moved: boolean };
  private missed = false;
  private next = 0; // the first row not read yet, counted from the start of the command
  private base = 0; // the screen's first row at the last look: from there on lines can still change
  private rewrites = 0;
  private cols: number;
  private now = -1;

  constructor(private term: Terminal, private recorder: Recorder) { this.cols = term.cols; }

  /** Reads for at most so many ms. True when there is more to read. */
  read(budget: number): boolean {
    const b = this.term.buffer.normal, gone = this.recorder.trimmed, r = this.recorder.cur;
    let end = b.baseY + b.cursorY; // the cursor's line isn't complete yet
    while (end > 0 && b.getLine(end)?.isWrapped) end--;
    if (this.cols !== this.term.cols) { // every row has moved: what was counted stays, and can't be taken back
      this.cols = this.term.cols;
      this.hits = [];
      this.next = this.base = gone + end;
    }
    const rewrites = r?.rewrites ?? 0;
    this.back(Math.min(gone + end, rewrites !== this.rewrites ? this.base : Infinity));
    this.rewrites = rewrites;
    let y = this.next - gone;
    if (y < 0) { this.missed = true; y = 0; while (y < end && b.getLine(y)?.isWrapped) y++; }
    const stop = performance.now() + budget;
    for (let n = 1; y < end; n++) {
      const from = y;
      let text = "";
      do { if (text.length < LONG) text += b.getLine(y)!.translateToString(!b.getLine(y + 1)?.isWrapped); y++; } while (y < end && b.getLine(y)!.isWrapped);
      if (WORTH.test(text)) this.line(text, gone + from, from - b.baseY - b.cursorY);
      if (n % 64 === 0 && performance.now() > stop) break;
    }
    this.next = gone + y;
    this.base = Math.min(this.next, gone + b.baseY);
    return y < end;
  }

  /** Forgets what was read from a row on, to read it again. */
  private back(row: number) {
    if (row >= this.next) return;
    while (this.hits.length && this.hits.at(-1)!.row >= row) {
      const h = this.hits.pop()!;
      this.counts[h.tone]--;
      if (h.mark) { h.mark.dispose(); this.marks.pop(); }
    }
    this.next = row;
  }

  private line(text: string, row: number, offset: number) {
    const tone = lineTone(text, scanTokens(text, true));
    if (tone !== "neutral") {
      const mark = tone === "err" && this.marks.length < MARKS ? this.term.registerMarker(offset) : undefined;
      if (mark) this.marks.push(mark);
      this.counts[tone]++;
      this.hits.push({ row, tone, mark });
    }
    if (!this.address && LISTEN_LINE.test(text)) this.address = scanTokens(text).find((t) => t.kind === "url" || t.kind === "addr")?.text ?? "";
    // "[12/40]" counts as progress once it has moved: a date or a score doesn't.
    const m = /(?:^|\s)[[(]?(\d{1,6})\/(\d{1,6})[\])]?(?=[\s:]|$)/.exec(text);
    if (m && +m[1] <= +m[2] && +m[2] > 1) this.step = this.step?.of === +m[2] ? { at: +m[1], of: +m[2], moved: this.step.moved || +m[1] > this.step.at } : this.step?.moved ? this.step : { at: +m[1], of: +m[2], moved: false };
  }

  /** What is worth saying so far; nothing for most commands. A log says "ok" about ordinary requests, so there only trouble counts. */
  facts(command: string, log = false): Fact[] {
    const { ok, err, warn, skip } = this.counts, tests = TESTS.test(command), out: Fact[] = [], more = this.missed ? "+" : "";
    const n = (k: number, one: string, many = one) => `${k.toLocaleString("en-US")}${more} ${k === 1 && !more ? one : many}`;
    if (this.address) out.push({ key: "at", text: `at ${this.address}`, tone: "neutral" });
    if (this.step?.moved) out.push({ key: "step", text: `${this.step.at} of ${this.step.of}`, tone: "neutral" });
    if (err) out.push({ key: "err", text: tests ? n(err, "failure", "failures") : n(err, "error", "errors"), tone: "err", jump: !log && this.marks.some((m) => m.line >= 0) });
    if (warn) out.push({ key: "warn", text: n(warn, "warning", "warnings"), tone: "warn" });
    if (!log && ok + skip >= 3) {
      if (ok) out.push({ key: "ok", text: n(ok, tests ? "passed" : "ok"), tone: "ok" });
      if (skip) out.push({ key: "skip", text: n(skip, "skipped"), tone: "skip" });
    }
    const lines = this.recorder.trimmed + this.term.buffer.normal.baseY + this.term.buffer.normal.cursorY;
    if (lines >= 1000) out.push({ key: "lines", text: `${lines.toLocaleString("en-US")} lines`, tone: "neutral" });
    return out;
  }

  /** The row of the next error in the terminal, from the first on and around again. */
  nextError(): number | undefined {
    const rows = this.marks.map((m) => m.line).filter((l) => l >= 0);
    if (!rows.length) return;
    this.now = rows.find((l) => l > this.now) ?? rows[0];
    return this.now;
  }

  dispose() { for (const m of this.marks) m.dispose(); this.marks = []; }
}
