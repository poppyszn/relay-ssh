// One tab: finished commands as page content, one live xterm below them, one scrollbar for both.
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { ANSI, draw, harvest, rowsAt, type Piece } from "./harvest";

const ACK_BATCH = 128 * 1024;
const WRITE_MAX = 32 * 1024;
const MAX_LINES = 200_000; // kept by one tab
const LIVE_LINES = 50_000; // kept by one command: a live row costs 12 bytes a column, a finished one only its text

export interface Rec {
  command: string; cwd: string; branch: string; startedAt: number; duration: number; exitCode: number;
  pieces: Piece[]; lines: number; dropped: number;
  el: HTMLElement; cap: HTMLElement; chunks: HTMLElement[];
}

export class Tab {
  recs: Rec[] = [];
  cur?: Rec; // the prompt waiting, or the command running
  running = false;
  total = 0;
  dropped = 0;
  following = true;
  term!: Terminal;
  ws!: WebSocket;
  webgl = false;
  cw = 0; ch = 0;
  /** Timings of the last hand-over, for the checks. */
  last = { harvestMs: 0, attachMs: 0 };
  onPrompt?: () => void; // B: the shell is ready for input
  onFinish?: (r: Rec) => void;

  page = document.getElementById("page")!;
  records = document.getElementById("records")!;
  live = document.getElementById("live")!;
  host = document.getElementById("host")!;
  private busy = false; // a hand-over is reading the buffer, so the terminal must not be resized
  private trimmed = 0;
  private liveRows = 0;
  private queued = false;
  private enc = new TextEncoder();

  private get lines() { return this.core.buffer; }
  private get core() { return (this.term as any)._core; }

  async open(url: string, token: string) {
    await Promise.all([document.fonts.load('400 13px "Geist Mono"'), document.fonts.load('500 13px "Geist Mono"'), document.fonts.load('700 13px "Geist Mono"')]);
    const term = this.term = new Terminal({
      scrollback: LIVE_LINES, allowProposedApi: true, fontFamily: '"Geist Mono", monospace', fontSize: 13, lineHeight: 1,
      cursorBlink: false, drawBoldTextInBrightColors: false, theme: { background: "#181818", foreground: "#cfcfcf", cursor: "#5fbfae", selectionBackground: "rgba(95,191,174,.28)",
        black: ANSI[0], red: ANSI[1], green: ANSI[2], yellow: ANSI[3], blue: ANSI[4], magenta: ANSI[5], cyan: ANSI[6], white: ANSI[7],
        brightBlack: ANSI[8], brightRed: ANSI[9], brightGreen: ANSI[10], brightYellow: ANSI[11], brightBlue: ANSI[12], brightMagenta: ANSI[13], brightCyan: ANSI[14], brightWhite: ANSI[15] },
    });
    term.open(this.host);
    try { term.loadAddon(new WebglAddon()); this.webgl = true; } catch { /* DOM renderer */ }
    this.measure();
    term.options.lineHeight = Math.max(1, 20 / this.ch);
    this.measure();
    // The page's text takes the terminal's exact cell, so nothing moves when a command is handed over.
    const probe = document.createElement("span");
    probe.textContent = "0".repeat(100);
    probe.style.cssText = "position:absolute;visibility:hidden;letter-spacing:0";
    this.page.append(probe);
    this.page.style.setProperty("--track", `${this.cw - probe.getBoundingClientRect().width / 100}px`);
    this.page.style.setProperty("--row", `${this.ch}px`);
    probe.remove();
    this.fit();

    this.parse();
    term.onData((d) => { this.follow(); this.send(d); });
    term.onBinary((d) => this.ws.send(Uint8Array.from(d, (c) => c.charCodeAt(0))));
    term.onResize(({ cols, rows }) => this.ctl({ t: "resize", c: cols, r: rows }));
    term.onWriteParsed(() => this.queue());
    term.buffer.onBufferChange((b) => {
      this.page.classList.toggle("alt", b.type === "alternate");
      this.queue();
    });
    this.lines.lines.onTrim?.((n: number) => { this.trimmed += n; });
    this.pageEvents();
    new ResizeObserver(() => this.fit()).observe(this.page);
    await this.connect(url, token);
    term.focus();
  }

  send(d: string) { this.ws.send(this.enc.encode(d)); }
  private ctl(m: object) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  report(result: string) { this.ctl({ t: "report", result }); }

  private measure() {
    const c = this.core._renderService.dimensions.css.cell;
    this.cw = c.width; this.ch = c.height;
  }

  fit() {
    if (this.busy) return;
    const cols = Math.max(20, Math.floor((this.page.clientWidth - 88) / this.cw));
    const rows = Math.max(5, Math.floor((this.page.clientHeight - 36) / this.ch));
    if (cols === this.term.cols && rows === this.term.rows) return;
    const widthChanged = cols !== this.term.cols;
    this.term.resize(cols, rows);
    if (widthChanged) this.rewrap();
    this.layout();
  }

  // Only blocks near the screen hold text in the page; the rest are empty boxes of the right height.
  private blocks = new WeakMap<Element, Piece>();
  private near = new IntersectionObserver((es) => { for (const e of es) this.show(e.target as HTMLElement, e.isIntersecting); },
    { root: document.getElementById("page"), rootMargin: "2000px 0px" });

  private show(el: HTMLElement, on: boolean) {
    const p = this.blocks.get(el);
    if (!p || on === !!el.firstChild) return;
    if (on) { draw(el, p); el.style.height = ""; return; }
    const s = getSelection();
    if (s && (el.contains(s.anchorNode) || el.contains(s.focusNode))) return;
    el.style.height = `${el.offsetHeight}px`;
    el.replaceChildren();
  }

  private block(p: Piece) {
    const el = document.createElement("div");
    el.className = "chunk";
    this.blocks.set(el, p);
    this.size(el, p);
    return el;
  }

  private size(el: HTMLElement, p: Piece) { el.style.height = `${rowsAt(p, this.term.cols) * this.ch}px`; }

  private rewrap() {
    for (const r of this.recs) r.chunks.forEach((c, i) => { if (!c.firstChild) this.size(c, r.pieces[i]); });
  }

  private async connect(url: string, token: string) {
    const q = new URLSearchParams({ token, cols: String(this.term.cols), rows: String(this.term.rows) });
    const ws = this.ws = new WebSocket(`${url}?${q}`);
    ws.binaryType = "arraybuffer";
    await new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = () => rej(new Error("socket failed")); });
    let unacked = 0;
    const ack = () => { if (unacked) { this.ctl({ t: "ack", n: unacked }); unacked = 0; } };
    ws.onmessage = (e) => {
      const data = new Uint8Array(e.data as ArrayBuffer);
      // xterm only yields between writes, and 256 KB of very short lines holds the page for over 100 ms.
      for (let i = 0; i < data.length; i += WRITE_MAX) {
        const part = data.subarray(i, i + WRITE_MAX);
        this.term.write(part, () => { unacked += part.length; if (unacked >= ACK_BATCH) ack(); });
      }
    };
    setInterval(ack, 50);
  }

  // --- markers -------------------------------------------------------------------------------

  private parse() {
    const p = this.term.parser;
    p.registerOscHandler(133, (d) => {
      const [kind, a = "", ...rest] = d.split(";");
      const tail = rest.join(";");
      if (kind === "A") this.prompt(a, tail);
      else if (kind === "B") this.onPrompt?.();
      else if (kind === "C") this.start([a, ...rest].join(";"));
      else if (kind === "D") {
        const wait = this.finish(Number(a) || 0);
        if (wait) return wait.then(() => true); // the parser holds the rest of the stream until then
      }
      return true;
    });
    // `clear` asks for the scrollback to go too; here that is the page.
    p.registerCsiHandler({ final: "J" }, (ps) => {
      if (ps[0] === 3 && this.running) {
        this.near.disconnect();
        for (const r of this.recs) r.el.remove();
        this.recs = []; this.total = 0; this.dropped = 0;
        this.cur!.command = "";
      }
      return false;
    });
  }

  private prompt(branch: string, cwd: string) {
    if (this.running) return; // printed by a program, not the shell
    if (!this.cur) {
      const el = document.createElement("div"), cap = document.createElement("div");
      el.className = "rec"; cap.className = "cap";
      el.append(cap);
      this.records.append(el);
      this.cur = { command: "", cwd, branch, startedAt: 0, duration: 0, exitCode: 0, pieces: [], lines: 0, dropped: 0, el, cap, chunks: [] };
    }
    this.cur.cwd = cwd; this.cur.branch = branch;
    this.cur.cap.textContent = cwd + (branch ? `  ${branch}` : "");
    this.layout();
  }

  private start(enc: string) {
    if (!this.cur || this.running) return;
    this.running = true;
    const r = this.cur;
    r.command = enc.replace(/%0A/g, "\n").replace(/%25/g, "%");
    r.startedAt = performance.now();
    const cmd = document.createElement("div");
    cmd.className = "cmd";
    cmd.textContent = r.command;
    r.el.append(cmd);
    this.reset();
    this.layout();
  }

  private finish(exit: number): Promise<void> | undefined {
    const r = this.cur;
    if (!r || !this.running) return;
    this.running = false;
    r.exitCode = exit;
    r.duration = performance.now() - r.startedAt;
    const t0 = performance.now();
    const out = document.createDocumentFragment();
    const done = () => {
      const t1 = performance.now();
      this.busy = false;
      r.dropped = this.trimmed;
      const secs = r.duration / 1000;
      if (exit) { const s = document.createElement("span"); s.className = "err"; s.textContent = `  exit ${exit}`; r.cap.append(s); }
      if (secs >= 1) r.cap.append(`  ${secs.toFixed(1)}s`);
      if (r.dropped) r.cap.append(`  first ${r.dropped.toLocaleString()} rows dropped`);
      this.reset();
      this.cur = undefined;
      if (!r.command && !r.lines) r.el.remove(); // `clear`
      else {
        r.el.append(out);
        this.recs.push(r);
        // What is on screen must be there in this very frame; the observer is a frame late.
        const h = this.page.clientHeight;
        this.live.style.height = `${this.ch}px`; this.liveRows = 0;
        if (this.following) this.page.scrollTop = this.page.scrollHeight;
        for (const [c, b] of r.chunks.map((c) => [c, c.getBoundingClientRect()] as const)) if (b.bottom > 0 && b.top < h) this.show(c, true);
        for (const c of r.chunks) this.near.observe(c);
        this.total += r.lines;
        this.limit();
      }
      this.layout();
      this.last = { harvestMs: t1 - t0, attachMs: performance.now() - t1 };
      this.fit();
      this.onFinish?.(r);
    };
    this.busy = true;
    const wait = harvest(this.term, this.used(true), (p) => {
      const el = this.block(p);
      out.append(el);
      r.pieces.push(p); r.chunks.push(el); r.lines += p.lines;
    });
    if (wait) return wait.then(done);
    done();
  }

  /** The oldest output goes first once the tab holds too much. */
  private limit() {
    while (this.total > MAX_LINES) {
      const r = this.recs[0], p = r.pieces.shift();
      if (p) { const c = r.chunks.shift()!; this.near.unobserve(c); c.remove(); r.lines -= p.lines; r.dropped += p.lines; this.total -= p.lines; this.dropped += p.lines; }
      else { r.el.remove(); this.recs.shift(); }
    }
  }

  private reset() {
    this.term.scrollToBottom(); // also ends xterm's own "user scrolled up" state
    this.term.clear();
    // xterm forgets cleared rows but still holds them, which is over 100 MB after a long command.
    const l = this.lines.lines;
    for (let i = l.length; i < l._array.length; i++) l._array[(l._startIndex + i) % l._array.length] = undefined;
    this.trimmed = 0;
  }

  // --- layout: the live terminal is a window onto its own rows, placed in the page's scroll -----

  /** Rows with something in them. `exact` leaves out the empty row a finished command's cursor rests on. */
  private used(exact = false) {
    const b = this.term.buffer.normal;
    const cursor = b.baseY + b.cursorY;
    let last = b.baseY + this.term.rows - 1;
    while (last > cursor && !b.getLine(last)?.translateToString(true)) last--;
    if (exact && last === cursor && !b.getLine(cursor)?.translateToString(true)) return cursor;
    return last + 1;
  }

  queue() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.layout(); });
  }

  layout() {
    if (this.busy || this.page.classList.contains("alt")) return;
    const total = this.used();
    if (total !== this.liveRows) {
      this.liveRows = total;
      this.live.style.height = `${total * this.ch}px`;
      this.host.style.height = `${Math.min(total, this.term.rows) * this.ch}px`;
    }
    if (this.following) this.page.scrollTop = this.page.scrollHeight;
    else this.syncLive();
  }

  /** Shows the rows of the live terminal that belong at the page's scroll position. */
  private syncLive() {
    const base = this.term.buffer.active.baseY;
    const line = this.following ? base : Math.min(base, Math.max(0, Math.round((this.page.scrollTop - this.live.offsetTop) / this.ch)));
    if (line !== this.term.buffer.active.viewportY) this.term.scrollToLine(line);
  }

  follow() {
    if (this.following) return;
    this.following = true;
    this.term.scrollToBottom();
    this.layout();
  }

  private pageEvents() {
    const page = this.page;
    page.addEventListener("scroll", () => {
      if (page.classList.contains("alt")) return;
      const gap = page.scrollHeight - page.clientHeight - page.scrollTop;
      if (gap < 4) { if (!this.following) this.follow(); }
      else if (this.userScroll > performance.now()) this.following = false;
      this.syncLive();
    });
    // Wheel events go to the page, unless the program on screen wants them.
    page.addEventListener("wheel", (e) => {
      if (page.classList.contains("alt") || this.term.modes.mouseTrackingMode !== "none") return;
      this.userScroll = performance.now() + 400;
      if (e.deltaY < 0 && page.scrollTop > 0) this.following = false;
      e.stopPropagation();
    }, { capture: true, passive: true });
    page.addEventListener("pointerdown", () => { this.userScroll = Infinity; });
    window.addEventListener("pointerup", () => {
      this.userScroll = performance.now() + 400;
      if (getSelection()?.isCollapsed) this.term.focus();
    });
    window.addEventListener("keydown", (e) => { if (!e.metaKey && document.activeElement !== this.term.textarea) this.term.focus(); }, true);
    document.addEventListener("copy", (e) => {
      const text = this.selected();
      if (text) { e.clipboardData!.setData("text/plain", text); e.preventDefault(); e.stopPropagation(); }
    }, true);
  }
  private userScroll = 0;

  /** The selected commands and output as text, whether or not it is drawn at the moment. */
  selected(): string {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return "";
    const range = sel.getRangeAt(0);
    const parts: string[] = [];
    for (const el of this.records.querySelectorAll(".cmd, .chunk")) {
      if (!range.intersectsNode(el)) continue;
      const r = document.createRange();
      r.selectNodeContents(el);
      const cutStart = range.compareBoundaryPoints(Range.START_TO_START, r) > 0, cutEnd = range.compareBoundaryPoints(Range.END_TO_END, r) < 0;
      if (cutStart) r.setStart(range.startContainer, range.startOffset);
      if (cutEnd) r.setEnd(range.endContainer, range.endOffset);
      parts.push(cutStart || cutEnd ? r.toString() : this.blocks.get(el)?.text ?? el.textContent!);
    }
    return parts.join("\n");
  }
}
