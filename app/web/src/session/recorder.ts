// Follows the shell's markers through the live terminal and turns each finished command into a record.
// It knows nothing of the page, so it runs the same against a headless terminal in the tests.
//
// Any program can print these markers. They decide what is drawn where, and nothing else.
import type { IMarker, Terminal } from "@xterm/xterm";
import { harvest, type Piece } from "./harvest";

export interface Rec {
  id: number;
  command: string;
  cwd: string;
  branch: string;
  host: string;
  user: string; // who the shell runs as, once that isn't who the session began as
  startedAt: number; // Date.now()
  duration: number; // ms
  exitCode: number | null; // null: still running, or no code to report
  pieces: Piece[];
  lines: number;
  dropped: number; // rows that had left the terminal before the command finished
  rewrites?: number; // in-place line rewrites (CSI A/F/G/K) while running: progress/steps vs append-only log
  kind: "command" | "login" | "background" | "startup"; // startup: printed before the first prompt
}

export interface Hooks {
  /** The shell is about to show a prompt; `r` is the record the next command will fill. */
  prompt(r: Rec): void;
  /** The prompt is drawn and the shell is reading keys. */
  ready(): void;
  started(r: Rec): void;
  piece(r: Rec, p: Piece): void;
  /** Called in the same task that empties the terminal, so nothing is drawn twice or not at all. */
  finished(r: Rec): void;
  /** `clear` ran. */
  cleared(): void;
  /** The screen was wiped at the prompt (Ctrl-L). */
  wiped(): void;
  /** The buffer is being read: the terminal must not be resized. */
  busy(on: boolean): void;
}

/** Where a shell is: enough to carry on without what it printed before. */
export interface Place { who: string; host: string; user: string; cwd: string; branch: string; command?: string; login?: boolean; startedAt?: number }

let ids = 0;

export class Recorder {
  cur?: Rec;
  running = false;
  /** A marker has been seen, so this shell is integrated. */
  marked = false;
  host = "";
  private shells = new Map<string, { host: string; user: string }>(); // the markers' name for a shell → where and who Relay says it is
  private who = ""; // the shell the current record belongs to
  private dialled = ""; // where the shell that is about to answer runs
  /** Rows of the running command that the terminal has already let go of. */
  trimmed = 0;
  /** The time, which is an earlier one while what was printed then is drawn again. */
  now: () => number = () => Date.now();
  private first = true;
  private reading = false;
  /** A prompt is being drawn: only the shell prints now. */
  prompting = false;
  private input?: IMarker; // where typing began
  private inputCol = 0;
  private cut?: IMarker;
  private sent?: IMarker; // the last row of a statement, once it was sent
  private more?: IMarker; // the last row psql asked for more of it on
  private out?: IMarker; // where the output of one that was found running begins

  constructor(private term: Terminal, private on: Hooks) {
    this.rows.onTrim?.((n: number) => { this.trimmed += n; });
    term.parser.registerOscHandler(133, (d) => {
      const [kind, ...f] = d.split(";");
      this.marked = true;
      if (kind === "A") this.prompt(f[0] ?? "", f[1] ?? "", f[2] ?? "");
      else if (kind === "B") this.ready();
      else if (kind === "C") this.start(f.join(";"));
      else if (kind === "K" && !this.running) { this.more = this.term.registerMarker(0); this.sent = undefined; }
      else if (kind === "D") {
        // While this promise is open the terminal's parser waits, so the next prompt can't mix in.
        const wait = this.finish(f[0] === "true" ? 1 : f[0] ? Number(f[0]) || 0 : null, f[1]);
        if (wait) return wait.then(() => true);
      }
      return true;
    });
    term.parser.registerCsiHandler({ final: "J" }, (p) => {
      if (p[0] === 3 && this.running && this.cur?.kind === "command") {
        this.cur.command = this.cur.command.trim() === "clear" ? "" : this.cur.command;
        this.on.cleared();
      } else if (p[0] === 2 && !this.running && this.cur) this.on.wiped();
      return false;
    });
    // Track in-place screen rewrites (progress bars, spinners, step updaters) without reading bytes.
    for (const final of ["A", "F", "G", "K"]) {
      term.parser.registerCsiHandler({ final }, () => {
        if (this.running && this.cur) this.cur.rewrites = (this.cur.rewrites ?? 0) + 1;
        return false;
      });
    }
  }

  private get rows() { return (this.term as any)._core.buffer.lines; }
  private get buf() { return this.term.buffer.normal; }
  private get cursor() { return this.buf.baseY + this.buf.cursorY; }
  private row(y: number) { return this.buf.getLine(y)?.translateToString(true) ?? ""; }

  private make(kind: Rec["kind"], command = ""): Rec {
    return { id: ++ids, command, cwd: "", branch: "", host: this.host, user: "", startedAt: this.now(), duration: 0, exitCode: null, pieces: [], lines: 0, dropped: 0, kind };
  }

  /** Starts a record for something Relay itself ran, such as `ssh name`. */
  begin(command: string) {
    this.who = "";
    this.shells.clear();
    this.cur = this.make("login", command);
    this.on.prompt(this.cur);
    this.running = true;
    this.reset();
    this.on.started(this.cur);
  }

  /** Output from the cursor's row on is Relay's own typing and stays out of the record. */
  cutHere(host = "") { this.cut = this.term.registerMarker(0); this.dialled = host; }

  get place(): Place | undefined {
    const r = this.cur;
    if (!r || !this.running && !this.blank) return;
    return { who: this.who, host: r.host, user: r.user, cwd: r.cwd, branch: r.branch, ...(this.running ? { command: r.command, login: r.kind === "login", startedAt: r.startedAt } : {}) };
  }
  /** Carries on at such a place. */
  resume(p: Place) {
    this.first = false;
    if (p.login) this.begin(p.command ?? "");
    else {
      this.marked = true;
      this.shells.set(p.who, { host: p.host, user: p.user });
      this.prompt(p.branch, p.cwd, p.who);
      this.ready();
      if (p.command !== undefined) this.start(p.command.replace(/%/g, "%25").replace(/\n/g, "%0A"));
    }
    if (this.cur && p.startedAt) this.cur.startedAt = p.startedAt;
  }

  /** The program behind the terminal has ended. */
  end(code: number): Promise<void> | undefined {
    this.cut = undefined; // no marker came, so nothing was cut
    return this.running ? this.finish(code) : undefined;
  }

  private prompt(branch: string, cwd: string, who: string) {
    if (this.running) return; // printed by a program
    if (this.dialled) this.shells.set(who, { host: this.dialled, user: "" });
    else if (!this.shells.has(who)) {
      const from = this.shells.get(this.who), name = who.split("@")[0];
      this.shells.set(who, from ? { host: from.host, user: name === this.who.split("@")[0] ? from.user : name } : { host: this.host, user: "" });
    }
    this.who = who;
    this.dialled = "";
    if (!this.cur) {
      this.cur = this.make("command");
      if (this.first && this.keep(this.cursor, "startup")) this.reset();
      this.first = false;
    }
    Object.assign(this.cur, { branch, cwd, ...this.shells.get(who) });
    this.prompting = true;
    this.on.prompt(this.cur);
  }

  private ready() {
    if (this.running || !this.cur) return;
    this.prompting = false;
    this.input?.dispose();
    this.input = this.term.registerMarker(0);
    this.inputCol = this.buf.cursorX;
    this.sent = this.more = undefined;
    this.on.ready();
  }

  /** Nothing is typed at the prompt: the cursor is where typing began, with nothing right after it. */
  get blank(): boolean {
    const y = this.input?.line ?? -1;
    return !this.running && y >= 0 && y === this.cursor && this.buf.cursorX === this.inputCol && !this.buf.getLine(y)?.translateToString(true, this.inputCol, this.inputCol + 12).trim();
  }

  /** What is typed on one line at the prompt, with the cursor at its end; undefined where that isn't so. */
  get typed(): string | undefined {
    const from = this.input?.line ?? -1, end = this.cursor;
    if (this.running || !this.cur || from < 0 || end < from) return;
    let text = "";
    for (let y = from; y <= end; y++) {
      const l = this.buf.getLine(y);
      if (!l || (y > from && !l.isWrapped)) return;
      text += l.translateToString(false, y === from ? this.inputCol : 0, y === end ? this.buf.cursorX : undefined);
    }
    if (this.buf.getLine(end)!.translateToString(true, this.buf.cursorX).trim() || this.row(end + 1)) return;
    return text;
  }

  /** Logical lines of [from, end): text with wrapped rows joined, and the row each starts on. */
  private logical(from: number, end: number) {
    const out: { y: number; text: string }[] = [];
    for (let y = from; y < end; y++) {
      const line = this.buf.getLine(y)!;
      const text = line.translateToString(!(y + 1 < end && this.buf.getLine(y + 1)!.isWrapped), y === this.input?.line ? this.inputCol : 0);
      if (line.isWrapped && out.length) out[out.length - 1].text += text;
      else out.push({ y, text });
    }
    return out;
  }

  private start(hint: string) {
    const r = this.cur;
    if (!r || this.running) return;
    this.running = true;
    this.prompting = false;
    const from = this.input && this.input.line >= 0 ? this.input.line : 0;
    const typed = this.logical(from, this.cursor);
    const told = hint.replace(/%0A/g, "\n").replace(/%25/g, "%");
    const first = told.split("\n")[0];
    const at = told ? typed.findIndex((l) => l.text.trimEnd().endsWith(first.trimEnd())) : -1;
    r.command = at >= 0 || !typed.some((l) => l.text.trim()) ? told
      : typed.map((l, i) => (i ? l.text.replace(/^> /, "") : l.text)).join("\n").trimEnd();
    // What a background job printed while the prompt was waiting sits above the command.
    this.keep(at > 0 ? typed[at].y : from);
    r.startedAt = this.now();
    r.rewrites = 0;
    this.reset();
    this.on.started(r);
  }

  /** Enter was pressed at psql's prompt, which has no mark of its own for a statement that begins. */
  enter() {
    if (this.running || !this.input || this.blank) return;
    this.sent = this.term.registerMarker(Math.max(0, this.used(true) - 1 - this.cursor));
  }
  /** More was printed since than a prompt would be. */
  get pouring() { return !this.running && !!this.sent && this.sent.line >= 0 && this.cursor - this.sent.line > this.term.rows; }
  /** What was sent brought no prompt, neither for more nor for the next statement: it runs. */
  run() {
    const r = this.cur, last = this.sent?.line ?? -1;
    if (!r || this.running || this.reading || last < 0 || this.cursor <= last) return;
    const { command, from } = this.statement(this.input?.line ?? -1);
    if (!command.trim()) return;
    Object.assign(r, { command, startedAt: this.now(), rewrites: 0 });
    this.running = true;
    this.prompting = false;
    if (from >= this.cursor && !this.row(this.cursor)) this.reset();
    else this.out = this.term.registerMarker(from - this.cursor);
    this.on.started(r);
  }
  /** What was typed from a row on, and the row its output begins on. */
  private statement(at: number) {
    const all = this.logical(Math.max(0, at), this.cursor), last = Math.max(at, this.sent?.line ?? this.more?.line ?? at);
    const n = Math.max(1, all.filter((l) => l.y <= last).length);
    return { command: all.slice(0, n).map((l, i) => (i ? l.text.replace(/^> /, "") : l.text)).join("\n").trimEnd(), from: all[n]?.y ?? this.cursor };
  }

  /** Moves rows that belong to no command onto the page. */
  private keep(end: number, kind: Rec["kind"] = "background") {
    let any = false;
    for (let y = 0; y < end && !any; y++) any = !!this.row(y);
    if (!any) return false;
    const b = this.make(kind);
    Object.assign(b, { host: this.cur!.host, user: this.cur!.user, cwd: this.cur!.cwd, branch: this.cur!.branch });
    const now = this.cur;
    void harvest(this.term, 0, end, (p) => { b.pieces.push(p); b.lines += p.lines; }, true);
    this.on.prompt(b);
    for (const p of b.pieces) this.on.piece(b, p);
    this.on.finished(b);
    this.cur = now;
    return true;
  }

  private finish(exit: number | null, who = ""): Promise<void> | undefined {
    if (this.reading) return;
    let from = 0;
    if (!this.running && this.cur && who && this.who && who !== this.who) {
      // The connection went away at the server's prompt, and this is the shell that ssh ran in.
      this.keep(this.used(true));
      this.reset();
      return;
    }
    // The shell that ran ssh is back without the server's shell ever having answered.
    if (this.running && who && who === this.who) { this.cut = undefined; this.dialled = ""; }
    if (!this.running) {
      // No C marker, as when bash runs a ( group ): the typed line is the command, the rest is output.
      const at = this.input?.line ?? -1;
      if (!this.cur || at < 0 || this.cursor <= at) return;
      const typed = this.statement(at);
      if (!typed.command.trim() || who === "psql" && !this.sent && /\^C$/.test(typed.command)) return;
      this.cur.command = typed.command;
      from = typed.from;
      this.on.started(this.cur);
    }
    else if (this.out) from = Math.max(0, this.out.line);
    this.out = undefined;
    const r = this.cur!;
    if (who === "psql" && /^\s*\\/.test(r.command)) exit = null; // psql remembers a failed statement past its own commands
    if (exit !== null && this.cut) exit = null; // the first marker from the server, not ssh's end
    r.exitCode = exit;
    r.duration = this.now() - r.startedAt;
    const cut = this.cut?.line ?? -1;
    const end = cut >= 0 ? Math.min(cut, this.used(true)) : this.used(true);
    this.cut = undefined;
    const done = () => {
      r.dropped = this.trimmed;
      this.running = this.reading = false;
      this.cur = undefined;
      this.on.busy(false);
      this.reset();
      this.on.finished(r);
    };
    this.reading = true;
    this.on.busy(true);
    const wait = harvest(this.term, from, end, (p) => {
      r.pieces.push(p);
      r.lines += p.lines;
      this.on.piece(r, p);
    });
    if (wait) return wait.then(done);
    done();
  }

  /** Rows with something in them. `exact` leaves out the empty row a finished command's cursor rests on. */
  used(exact = false) {
    const b = this.buf, cursor = this.cursor;
    let last = b.baseY + this.term.rows - 1;
    while (last > cursor && !this.row(last)) last--;
    if (exact && last === cursor && !this.row(cursor)) return cursor;
    return last + 1;
  }

  private reset() {
    this.term.scrollToBottom(); // also ends the terminal's own "user scrolled up" state
    this.term.clear();
    // The terminal forgets cleared rows but still holds them: over 100 MB after a long command.
    const l = this.rows;
    if (l._array) for (let i = l.length; i < l._array.length; i++) l._array[(l._startIndex + i) % l._array.length] = undefined;
    this.trimmed = 0;
  }
}
