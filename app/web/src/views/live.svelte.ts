// Follows a command that prints a log, while it runs. It reads lines the terminal has already drawn and
// finished with, so the program and the terminal never wait for it. In a flood it shows only the newest lines and
// catches up afterwards. If the program goes back over its own output, it gives up and the terminal shows through again.
import type { Terminal } from "@xterm/xterm";
import { harvest, type Piece } from "../session/harvest";
import type { Recorder } from "../session/recorder";
import { Log } from "./log";
import { finish, Source } from "./source";

const KEEP = 10_000; // lines; all of them are there again when the command ends
const BURST = 5_000; // rows in one go that are too many to keep up with
const NEWEST = 500; // lines shown in a flood

export class LiveLog {
  version = $state(0);
  tail = $state(""); // a line the program hasn't finished, such as a question
  source = new Source([]);
  log = new Log();
  filter = "";
  private pieces: Piece[] = [];
  private next = 0; // the first row not read yet, counted from the start of the command
  private furthest = 0;
  private cols: number;
  private flood = 0; // when the last one was seen, until it has caught up
  private fresh = true; // starting over, so a lot at once is expected

  constructor(private term: Terminal, private recorder: Recorder) { this.cols = term.cols; }

  /** Starts again from the newest lines, after a time without updates. */
  restart() { this.cols = 0; }

  /** Reads what is new. False when the log can't be followed. */
  update(following: boolean): boolean {
    const b = this.term.buffer.normal, gone = this.recorder.trimmed, cursor = b.baseY + b.cursorY;
    const flooded = !this.fresh && this.term.cols === this.cols && (this.next < gone || gone + cursor - this.next > BURST);
    if (flooded && !following) return true; // scrolled up: what is being read stays
    if (flooded) this.flood = performance.now();
    else if (this.flood && following && performance.now() - this.flood > 600) { this.flood = 0; this.restart(); }
    if (flooded) this.begin(gone + Math.max(0, cursor - NEWEST));
    if (this.term.cols !== this.cols) { // every row has moved
      this.cols = this.term.cols;
      this.begin(gone + Math.max(0, cursor - KEEP)); this.furthest = 0;
    }
    if (gone + cursor < this.furthest) return false;
    this.furthest = gone + cursor;
    let from = this.next - gone, end = cursor;
    while (end > 0 && b.getLine(end)?.isWrapped) end--; // the last line isn't complete yet
    while (this.fresh && from < end && b.getLine(from)?.isWrapped) from++;
    if (end - from > KEEP) { from = end - KEEP; while (b.getLine(from)?.isWrapped) from++; }
    if (end > from) {
      void harvest(this.term, from, end, (p) => { this.pieces.push(p); this.source.add(p); }, true);
      this.next = gone + end;
      if (following && this.source.lines.length > KEEP * 1.5) {
        let n = this.source.lines.length;
        while (n - this.pieces[0].lines > KEEP) n -= this.pieces.shift()!.lines;
        this.source = new Source(this.pieces); this.log = new Log();
      }
      finish(this.log.read(this.source.lines));
    }
    this.fresh = false;
    let tail = "";
    for (let y = end; y <= cursor; y++) tail += b.getLine(y)?.translateToString(y === cursor) ?? "";
    if (tail !== this.tail) this.tail = tail;
    if (end > from || !this.version) this.version++;
    return true;
  }

  private begin(row: number) { this.pieces = []; this.source = new Source([]); this.log = new Log(); this.next = row; this.fresh = true; }
  /** It isn't up to date, though nothing more may come. */
  get behind() { return !!this.flood; }

  get lines() { return this.source.lines; }
}
