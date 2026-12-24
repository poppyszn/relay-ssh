// One tab: finished commands as page content, one live terminal below them, one scrollbar for both.
import { Tables } from "../db/tables.svelte";
import { reid } from "../reid/reid.svelte";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import { ask, copyText, socketBase, token } from "../control";
import { base, count, duration, elapsed } from "../format";
import { change, fontFamily, isLight, save, settings } from "../settings.svelte";
import { keysOf } from "../shortcuts.svelte";
import { dials, prompts, switches } from "./dial";
import { question, refusal, type Question, type Refusal } from "./login";
import type { TalkFind } from "../agent/find.svelte";
import { pattern, rangeIn, search, type Match, type Query } from "./find";
import { draw, rowsAt, type Piece } from "./harvest";
import { meant, type Note, type Tab } from "./past";
import { linksIn, linkUnder, type Link } from "./links";
import { Reader, type Fact } from "./reader";
import { Recorder, type Rec } from "./recorder";
import type { Place } from "../assist/assist.svelte";
import type { PendingAction, ReadyAction } from "../actions/extension";
import { flushSync, mount, unmount, untrack } from "svelte";
import Tally from "../ui/Tally.svelte";
import { asksPassword, asksRemotely, type Offer } from "../vault";
import { detect, names, noun, program, type ViewKind } from "../views/detect";
import { learn, past, remember, suggestion, word } from "./suggest";
import { Acp } from "../agent/acp";
import { ledger } from "../agent/ledger.svelte";
import { agentOf, agents, mark, type AgentId } from "../agent/agents";
import { dialogOn, drop, empty, modeOn, next, sent, unsent, type Heard, type Talk } from "../agent/talk";
import { LiveLog } from "../views/live.svelte";
import { recordMisread } from "../views/read/record";
import { shouldNotify } from "../notify";
import { guess, show as showView, showLive, showTalk, type Guess, type Shown } from "../views/show.svelte";

const ACK_BATCH = 128 * 1024;
const WRITE_MAX = 32 * 1024; // xterm only yields between writes, and a big write of short lines holds the page too long
const LIVE_LINES = 50_000; // kept by one running command: a live row costs 12 bytes a column, a finished one only its text
const HOLD = 50; // ms a command's first output may be kept back
const RETRIES = [1, 2, 4, 8, 15]; // seconds; any further ones wait as long as the last

export interface Tunnel { type: string; listen: string; target: string }
/** A saved connection, as Go sends it and takes it back. `run` is the command it opens with. */
export interface Connection {
  id: string; name: string; alias: string; run: string; folder: string; protocol: string;
  host: string; user: string; port: number; auth: string; key: string; jump: string; forwardAgent: boolean; tunnels: Tunnel[];
  instance: string; region: string; awsProfile: string; command: string;
  target: string; database: string; writes: boolean; // where a tunnel leads, and a database
  blocks: string; production: boolean; approvals: string;
  restored: string; // the backup a command came from, until it was checked
}
export type Target = { kind: "local" } | { kind: "saved"; conn: Connection } | { kind: "signin"; conn: Connection } | { kind: "host"; host: string };
interface View { el: HTMLElement; cap: HTMLElement; chunks: HTMLElement[] }

export type End =
  | { why: "exited"; code: number }
  | { why: "failed"; code: number; message: string; refused?: Refusal }
  | { why: "closed"; code: number }
  | { why: "rest" } // from last time, and not connected again yet
  | { why: "dropped"; at: number; attempt: number; left: number };

/** A password prompt, as Go sees it, with the vault entries for it. */
export interface Card {
  prompt: number; // 0: inside a remote session
  program: string; target: string; checked: boolean; why: string; locked: boolean; fits: Offer[]; others: Offer[];
  open: boolean; choosing: boolean; pick?: Offer; refused: boolean; at: number;
}
export interface Typed { prompt: number; exists: boolean; program: string; target: string; id: string; name: string }

let ids = 0, dialsMade = 0;
// Tabs that keep their GPU drawing while hidden, so going back to one is immediate. Browsers allow about 16.
const KEEP_DRAWN = 8;
let drawn: Session[] = [];
const DIALOG = "Claude Code is asking something on its own screen.";
const BRANCH = '<svg class="branch" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" role="img" aria-label="branch"><circle cx="3.2" cy="2.3" r="1.3"/><circle cx="3.2" cy="9.7" r="1.3"/><circle cx="8.8" cy="3.8" r="1.3"/><path d="M3.2 3.6v4.8M8.8 5.1c0 1.9-5.6 1.1-5.6 3.3"/></svg>';

const drawing = () => `${isLight()} ${settings.scale} ${settings.line} ${settings.font} ${settings.contrast}`;

let sound: AudioContext | undefined;
function beep() {
  sound ??= new AudioContext();
  const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime;
  o.frequency.value = 660;
  g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  o.connect(g).connect(sound.destination);
  o.start(t); o.stop(t + 0.2);
}

export class Session {
  id = ++ids;
  // What the interface around the page shows.
  cwd = $state("~");
  command = $state(""); // running now
  since = $state(0);
  now = $state(Date.now());
  full = $state(false); // a full-screen program covers the page
  integrated = $state(false);
  phase: "starting" | "connecting" | "live" | "ended" = $state("starting");
  ending: End | undefined = $state();
  offer = $state(false); // ask to turn blocks on for this remote shell
  dialled = $state(""); // the host of an ssh command typed here, while it runs
  away = $state(""); // the server whose shell is answering, when it isn't the tab's own
  user = $state(""); // who the shell runs as, after su or sudo
  untouched = $state(true); // nothing has been run here yet
  plain = $state(false); // blocks are off, and the page says so
  scrolledUp = $state(false);
  fresh = $state(0); // lines printed since scrolling up
  above = $state(""); // the running command, while its heading is off screen
  selection = $state({ lines: 0, commands: 0 });
  unseen: "" | "done" | "failed" = $state(""); // finished while another tab was in front
  finder: TalkFind | undefined = $state.raw(); // searches the conversation, while there is one
  get found() { const f = this.finder; return f ? { at: f.at, of: f.spots.length } : { at: this.match, of: this.matches.length }; }
  matches: Match[] = $state.raw([]);
  match = $state(-1);

  recs: Rec[] = [];
  views = new Map<Rec, View>();
  term!: Terminal;
  recorder!: Recorder;
  visible = false;
  front = false; // it has the keyboard; the other panes of a split tab are only visible
  touched = 0; // the higher, the later it was in front
  title = $state(""); // the name the user gave it
  cw = $state(8); ch = $state(20); cols = $state(80);
  shown = new Map<Rec, Shown>(); // commands drawn as a table, a log or a tree
  guesses = new Map<Rec, Guess>();
  menu: { r: Rec; right: number; top: number; above: number; kind: "views" | "more" } | undefined = $state.raw();
  last = { handoverMs: 0 };
  onReady?: () => void; onFinish?: (r: Rec) => void; // for the checks
  onTick?: () => void;
  printedAt = 0; // when output last arrived; plain, so arriving output wakes nothing

  private page!: HTMLElement; private records!: HTMLElement; private live!: HTMLElement; private host!: HTMLElement;
  private actions!: HTMLElement;
  private ws?: WebSocket;
  private gl?: WebglAddon;
  private busy = false;
  private total = 0;
  private liveRows = 0;
  private looked = ""; // the theme and size it was last drawn in
  private queued = false;
  private following = true;
  private freshFrom = 0;
  private userScroll = 0;
  private focused?: Rec;
  private enc = new TextEncoder();
  private blocks = new WeakMap<Element, Piece>();
  private resizer?: ResizeObserver;
  private near!: IntersectionObserver;
  private authed = false;
  private needed = false; // the login needed something typed
  private quiet = 0;
  private tick = 0;
  private attempt = 0; // automatic reconnects since the last login
  private droppedAt = 0;
  private agreed = false; // blocks were turned on in this tab, so a reconnect doesn't ask again
  private gone = false;

  constructor(public target: Target, private start: { attach?: string; cwd?: string; rest?: boolean; behind?: boolean } = {}) {
    if (start.cwd) this.cwd = start.cwd;
    this.opening = !!start.behind;
    if (this.through || this.tunnel) this.phase = "connecting";
  }

  // --- passwords: what the vault can do at a prompt ----------------------------------------------------

  card: Card | undefined = $state.raw();
  saving: Typed | undefined = $state.raw(); // a password that was typed and worked
  gift: { name: string; programs: string[] } | undefined = $state.raw(); // goes to the next command
  tab = ""; // what Go calls this terminal
  private prompt = 0; // the open one, as Go counts them
  private held = 0;
  private lookups = 0; // only the last answer counts, and none after typing has begun
  private lastFill = "";
  private remoteAt = ""; // the line on a server that was looked at already
  private remoteWait = 0;

  private get lastLine() {
    const b = this.term.buffer.active, y = b.baseY + b.cursorY;
    return b.getLine(y)?.translateToString(true, 0, b.cursorX) ?? "";
  }

  /** Go says the program in front has turned the echo off to ask for something. */
  private async prompted(n: number) {
    this.prompt = n;
    this.waits = !!n;
    if (this.card?.prompt || n) this.card = undefined;
    if (!n || !settings.offerFill) return;
    const drawn = () => new Promise<void>((r) => this.term.write("", r));
    await drawn();
    if (!this.lastLine.trim()) { await new Promise((r) => setTimeout(r, 100)); await drawn(); }
    if (asksPassword(this.lastLine)) await this.lookUp(n);
  }

  private async lookUp(n: number, open = false, program = "", hosts: string[] = [], nested = false) {
    const turn = ++this.lookups;
    const r = await ask<Card | null>("prompt", { tab: this.tab, prompt: n, program, hosts, nested }).catch(() => null);
    if (!r || this.prompt !== n || this.gone || turn !== this.lookups) return;
    // On a server the password that logs in there is the likely one, so it is shown, with what it isn't for yet.
    const login = n || r.fits.length ? undefined : r.others.find((o) => o.host), first = r.fits[0] ?? login;
    const refused = !!first && this.lastFill === `${first.id} ${r.program} ${r.target}`;
    this.card = { ...r, prompt: n, refused, pick: login, choosing: open && !login && !r.fits.length && !!r.others.length, open: open ? r.locked || r.fits.length + r.others.length > 0 : !!first || r.locked && (r.checked || !n && r.program === "sudo"), at: performance.now() };
    if (this.card.open) this.layoutSoon();
  }

  /** The same for a prompt on a server, where only its words are there to go by. */
  private lookRemotely() {
    clearTimeout(this.remoteWait);
    if (this.prompt || !settings.offerFill || this.full || this.phase !== "live" || !(this.remote || this.away || this.dialled)) return;
    const line = this.lastLine, b = this.term.buffer.active, where = `${this.recorder.cur?.id} ${b.baseY + b.cursorY} ${line}`;
    if (!asksRemotely(line)) { this.remoteAt = ""; if (this.card?.prompt === 0) this.card = undefined; return; }
    if (where === this.remoteAt) return;
    this.remoteWait = window.setTimeout(() => {
      if (this.prompt || !asksRemotely(this.lastLine)) return;
      this.remoteAt = where;
      void this.lookUp(0, false, ...this.remoteAsker(line));
    }, 250);
  }
  private firstHop = ""; // where the ssh typed at this Mac's own prompt went
  private remoteAsker(line: string): [string, string[], boolean] {
    const c = this.conn, cmd = this.recorder.cur;
    const running = cmd && this.integrated && cmd.kind === "command" && cmd.command !== this.heading && !this.dialled ? program(cmd.command) : "";
    const host = this.dialled || this.away, nested = !!host && host !== (this.name || this.firstHop);
    return [/^\[sudo\b/.test(line) ? "sudo" : running, (nested ? [host] : [host, this.name, c?.host ?? "", c?.alias ?? "", c?.instance ?? ""]).filter(Boolean), nested];
  }

  /** Opens the vault's list at the prompt that is there now, or looks again once the vault is open. */
  choosePassword() {
    if (this.prompt) void this.lookUp(this.prompt, true);
    else if (asksRemotely(this.lastLine) && this.phase === "live") void this.lookUp(0, true, ...this.remoteAsker(this.lastLine));
    else this.say("Nothing here is asking for a password");
  }
  vaultChanged() {
    if (this.card?.locked) void this.lookUp(this.prompt);
    if (this.saving) void this.offerToSave(this.saving.prompt);
  }

  async fill(o: Offer, sure = false, allow = false) {
    const c = this.card;
    if (!c) return;
    this.card = undefined;
    this.focus();
    this.lastFill = `${o.id} ${c.program} ${c.target}`;
    if (this.phase === "connecting") this.needed = true;
    try { await ask("prompt-fill", { tab: this.tab, prompt: c.prompt, id: o.id, sure, allow }); }
    catch (e) { this.lastFill = ""; this.say((e as Error).message); }
  }
  closeCard() { this.card = undefined; this.focus(); }

  private heard(n: number, worked: boolean) {
    this.held = n;
    if (!n) this.saving = undefined;
    else if (!settings.offerSave) this.dropTyped();
    else if (worked) void this.offerToSave(n);
  }
  /** The program that asked is done. Only success says the password was right. */
  private judged(ok: boolean) {
    this.lastFill = "";
    if (!this.held || this.saving) return;
    if (ok) void this.offerToSave(this.held); else this.dropTyped();
  }
  private async offerToSave(n: number) {
    const r = await ask<Omit<Typed, "prompt"> | null>("prompt-typed", { tab: this.tab, prompt: n }).catch(() => null);
    this.held = 0;
    if (!r || this.gone) { this.saving = undefined; return; }
    if (settings.neverSave[`${r.program} ${r.target}`]) return this.dropTyped();
    this.saving = { ...r, prompt: n };
    this.layoutSoon();
  }
  async saveTyped() {
    const k = this.saving;
    if (!k) return;
    if (!k.exists) { this.needVault?.(); return; } // the card stays, and knows once there is one
    this.saving = undefined;
    const name = this.conn && k.program === "ssh" ? this.conn.name : k.target === "localhost" ? `${k.program} on this Mac` : k.target;
    try { await ask("prompt-save", { tab: this.tab, prompt: k.prompt, id: k.id, name }); this.say(k.id ? `Updated “${k.name}” in the vault` : `Saved in the vault as “${name}”`); this.saved?.(); }
    catch (e) { this.say((e as Error).message); }
    this.focus();
  }
  dropTyped() { this.held = 0; this.saving = undefined; void ask("prompt-drop", { tab: this.tab }); if (this.front) this.focus(); }
  needVault?: () => void; saved?: () => void;

  // --- the sidebar's assistant: one conversation across tabs, acting here when asked -----------------------

  by = new Map<Rec, AgentId>(); // who ran a command, if not the user
  askAbout?: (r: Rec) => void;
  explain?: (r: Rec) => void;
  clearExplain?: () => void;
  evictChat?: () => void;
  notify?: (r: Rec) => void;
  notifyAgent?: (title: string, command: string, detail: string, bad?: boolean) => void;
  private expecting?: (r: Rec) => void;
  private ends = new Map<Rec, () => void>();

  /** A shell without blocks is in front, as far as its last line tells. */
  private get bare() { return this.phase === "live" && !this.full && !this.talk && !(this.integrated && !this.running) && prompts(this.lastLine); }
  /** Why nothing can be typed for the assistant now; empty if it can. */
  get occupied(): string {
    if (this.gone || this.phase === "ended") return "The session in this tab has ended.";
    if (this.phase !== "live") return "The tab is still connecting.";
    if (this.prompt || asksRemotely(this.lastLine)) return "A program in the tab is asking for a password. Only the user can type it.";
    if (this.integrated && !this.running) return this.recorder.blank ? "" : "The user has typed something at the prompt. It has to be run or cleared first.";
    if (this.bare) return "";
    return this.command ? `This is still running in the tab: ${this.command}` : "The shell isn't at a prompt.";
  }

  /** Runs a command for the assistant as if it had been typed, and gives its record once it has started. */
  runFor(line: string, who?: AgentId, tables = false): Promise<Rec | undefined> {
    return new Promise((res) => {
      const done = (r?: Rec) => { clearTimeout(wait); this.expecting = undefined; res(r); };
      const wait = setTimeout(() => done(), 5000);
      this.expecting = (r) => { if (tables) this.forTables.add(r); if (who) { this.by.set(r, who); this.noteThen({ by: who, command: r.command }); } done(r); };
      this.put(line);
    });
  }
  /** Runs a statement of the tables, and gives it once it is over. */
  async ranOut(line: string): Promise<Rec> {
    const why = !this.occupied ? "" : this.phase !== "live" ? "The database isn't connected" : this.integrated && !this.running ? "Something is typed at the prompt. Run or clear it first" : "The prompt is still busy with something else";
    if (why) throw new Error(why);
    const r = await this.runFor(line, undefined, true);
    if (!r) throw new Error("psql didn't take this. Look at the prompt");
    await this.over(r);
    if (this.gone || this.phase !== "live") throw new Error("The database isn't connected");
    return r;
  }
  private forTables = new WeakSet<Rec>(); // run for the tables
  tables: Tables | undefined = $state.raw();
  private asTables = $state(false);
  /** The tables are in front of the prompt. A password or a program that takes the screen is answered at the prompt. */
  get browsing() { return this.asTables && !!this.tables && this.phase === "live" && !this.full && !this.card && !this.saving; }
  showTables(on = !this.browsing) {
    if (!this.database || !this.integrated) return;
    if (on) this.tables ??= new Tables(this);
    this.asTables = on;
    flushSync();
    if (this.front) this.focus();
  }

  over(r: Rec): Promise<void> { return this.recs.includes(r) || this.gone ? Promise.resolve() : new Promise((res) => this.ends.set(r, res)); }

  /** The same where no marker tells a command's end: what is printed until the prompt is back, or nothing more comes. */
  async runBare(line: string, still: () => boolean): Promise<{ text: string; back: boolean }> {
    const from = this.term.registerMarker(0), start = performance.now();
    this.quiet = start;
    this.put(line);
    let back = false;
    while (still() && !this.gone && performance.now() - start < 120_000) {
      await new Promise((r) => setTimeout(r, 200));
      if (back = performance.now() - this.quiet > 900 && prompts(this.lastLine)) break;
    }
    const b = this.term.buffer.active, out: string[] = [];
    for (let y = Math.max(0, from?.line ?? 0) + 1; y < b.baseY + b.cursorY + (back ? 0 : 1); y++) {
      const l = b.getLine(y), text = l?.translateToString(true) ?? "";
      if (l?.isWrapped && out.length) out[out.length - 1] += text; else out.push(text);
    }
    from?.dispose();
    return { text: out.join("\n"), back };
  }
  /** Counts rows at psql's own prompt, in a transaction that can only read and is thrown away. */
  async countRows(query: string): Promise<string> {
    if (this.occupied) throw new Error(this.occupied);
    if (this.recorder.cur?.branch) throw new Error("a transaction is open here");
    const r = await this.runFor(`BEGIN READ ONLY; SET LOCAL statement_timeout = '5s'; ${query}; ROLLBACK;`);
    if (!r) throw new Error("psql didn't run it");
    await this.over(r);
    const said = r.pieces.map((p) => p.text).join("\n");
    return /^ *(\d+)$/m.exec(said)?.[1] ?? Promise.reject(new Error(/^ERROR: +(.*)/m.exec(said)?.[1] ?? "psql gave no number"));
  }
  private put(line: string) {
    this.follow();
    this.send(this.term.modes.bracketedPasteMode ? `\x1b[200~${line.replace(/\x1b/g, "")}\x1b[201~` : line);
    if (!this.database) return this.send("\r");
    setTimeout(() => { this.sending(); this.send("\r"); }, 80); // where a statement ends is known once it shows
  }

  /** Brings a command into view. */
  reveal(r: Rec) {
    if (!this.recs.includes(r)) return;
    this.leave();
    this.focusRecord(r);
    this.views.get(r)!.el.scrollIntoView({ block: "nearest" });
    this.place();
  }

  /** Brings what an agent did into view, in the conversation that goes on or one that has ended. */
  revealTool(id: string) {
    const key = (t: Talk) => t.items.find((i) => i.kind === "tool" && i.id === id)?.key;
    const now = this.talk && key(this.talk);
    if (now !== undefined) { if (this.own) this.showOwn(false); requestAnimationFrame(() => this.toTool?.(now)); return; }
    for (const [r, t] of this.talks) {
      const k = key(t);
      if (k === undefined) continue;
      this.reveal(r);
      if (this.shown.get(r)?.kind !== "agent") this.toggleView(r);
      let tries = 0; // a long one is drawn from its end
      const go = () => { const el = this.views.get(r)?.el.querySelector(`[data-tools~="${k}"]`); if (el) { this.leave(); el.scrollIntoView({ block: "center" }); this.place(); } else if (tries++ < 60) requestAnimationFrame(go); };
      return go();
    }
    this.focus();
  }

  // --- Claude Code: its conversation, drawn from what its hooks report -----------------------------------

  talk: Talk | undefined = $state.raw(); // while it runs
  own = $state(false); // its own screen is in front
  talks = new Map<Rec, Talk>(); // the ones that have ended
  toTool?: (key: number) => void; // brings a line of the conversation into view
  private run = 0; // this conversation in the record of what agents ran
  toField?: () => void; // puts the cursor in the conversation's own field
  toFind?: () => void; // finding in the tables is finding a table
  /** The conversation covers the terminal. */
  get talking() { return !!this.talk && !this.own; }

  choice: string | undefined = $state.raw(); // an agent waits to be told how to start
  private folder = "";
  private acp?: Acp;

  /** An agent that can work without a screen is about to start. */
  private async starting(id: string, folder: string) {
    for (let i = 0; i < 100 && !this.running; i++) await new Promise((r) => setTimeout(r, 20)); // the news can be ahead of the terminal
    if (!this.running || this.gone) return this.decide(id);
    this.folder = folder;
    if (settings.agy === "own") this.decide(id);
    else if (settings.agy === "relay") void this.converse(id);
    else { this.choice = id; this.layoutSoon(); }
  }
  /** The answer to the question of how, which is kept for the next time. */
  choose(how: "relay" | "own") {
    const id = this.choice;
    if (!id) return;
    change("agy", how);
    this.choice = undefined;
    if (how === "relay") void this.converse(id); else this.decide(id);
    this.focus();
  }
  private async converse(id: string) {
    const tab = this.tab;
    const acp = this.acp = new Acp((line) => void ask("agent-line", { tab, line }).catch(() => {}), (f) => {
      if (this.acp !== acp || !this.talk) return;
      const was = this.talk;
      this.talk = f(was);
      ledger.talk(this.run, this, was, this.talk);
      if (!this.visible) {
        if (this.talk.asks.length > was.asks.length) this.notifyAgent?.("Agent needs you", agents[this.talk.agent].name, "Waiting for your answer");
        if (was.state === "working" && this.talk.state === "ready") { this.unseen = "done"; this.notifyAgent?.("Agent finished", agents[this.talk.agent].name, "Finished its turn"); }
      }
    }, "antigravity");
    this.run = ledger.begin("antigravity", this, this.folder);
    this.talk = { ...empty, agent: "antigravity", cwd: this.folder };
    this.own = false;
    if (this.front) queueMicrotask(() => { if (!document.activeElement?.closest(".side, .dialog")) this.focus(); });
    try { await ask("agent-open", { tab, id }); } catch { this.acp = this.talk = undefined; return; }
    void acp.start(this.folder);
  }
  /** Ends an agent without a screen, as closing its window would. */
  leaveAgent() {
    const was = this.acp;
    if (!was) return;
    void ask("agent-close", { tab: this.tab }).catch(() => {});
    // macOS doesn't always tell a program that its pipe has closed.
    setTimeout(() => { if (this.acp === was && this.running && !this.gone) this.send("\x03"); }, 1200);
  }
  /** Ends it and starts it again on its own screen. */
  ownScreen() {
    if (!this.acp) return;
    const was = this.onReady;
    this.onReady = () => { this.onReady = was; was?.(); this.send("command agy\r"); };
    this.leaveAgent();
  }
  pickFor(id: string, value: string) { void this.acp?.pick(id, value); }

  hear(h: Heard) {
    if (h.start !== undefined && h.id) return void this.starting(h.id, h.start);
    if (h.line) return this.acp?.hear(h.line);
    if (h.gone && h.gone === this.choice) { this.choice = undefined; return; }
    if (!this.running || this.gone) { if (h.id) this.decide(h.id); return; }
    if (!this.talk) {
      if (h.gone || h.event?.hook_event_name === "SessionEnd") return;
      this.run = ledger.begin("claude", this, h.event?.cwd);
      this.talk = empty;
      this.own = this.wasAway || settings.views !== "auto" || !!settings.hidden.agent || !!settings.original[program(this.command)];
      if (this.front) queueMicrotask(() => { if (!document.activeElement?.closest(".side, .dialog")) this.focus(); });
    }
    const was = this.talk;
    this.talk = next(was, h, Date.now());
    if (h.event) ledger.hook(this.run, this, h.event, h.id ?? "");
    if (!this.visible) {
      const before = was.asks.length, after = this.talk.asks.length;
      if (after > before) this.notifyAgent?.("Agent needs you", agents[this.talk.agent].name, this.talk.elsewhere || "Waiting for your answer");
      if (was.state === "working" && this.talk.state === "ready" && !after) {
        const bad = h.event?.hook_event_name === "StopFailure";
        this.unseen = bad ? "failed" : "done";
        this.notifyAgent?.(bad ? "Agent stopped with an error" : "Agent finished", agents[this.talk.agent].name, bad ? this.talk.items.at(-1)?.kind === "note" ? (this.talk.items.at(-1) as any).title : "It stopped with an error" : "Finished its turn", bad);
      }
    }
  }

  /** Answers a question; without a decision it is left to Claude Code's own screen. */
  decide(id: string, decision?: object) {
    if (this.acp) { const d = decision as { option: string; behavior: string } | undefined; if (d) this.acp.decide(id, d.option, d.behavior === "deny"); return; }
    if (decision) ledger.answer(this.run, id, (decision as { behavior?: string }).behavior !== "deny");
    if (this.talk) this.talk = drop(this.talk, id, (decision as { behavior?: string })?.behavior === "deny" ? "denied" : "running");
    ask("agent", { tab: this.tab, id, decision }).catch(() => { if (decision) this.say("Claude Code already has an answer to that"); });
  }
  /** As Esc on its own screen: the question goes away and Claude Code stops. */
  escape() {
    if (this.acp) return this.acp.cancel();
    const asks = this.talk?.asks ?? [];
    this.send("\x1b");
    for (const a of asks) this.decide(a.id);
  }

  /** Types a message into Claude Code, as a paste so that it stays in one piece. */
  async message(text: string): Promise<boolean> {
    if (this.acp) { if (this.talk?.asks.length) return false; void this.acp.prompt(text); return true; }
    for (let i = 0; i < 8 && dialogOn(this.foot); i++) await new Promise((r) => setTimeout(r, 100)); // one just answered takes a moment to go
    if (!this.talk || this.talk.asks.length) return false;
    if (dialogOn(this.foot)) { this.talk = { ...this.talk, elsewhere: DIALOG }; return false; }
    void this.type(text);
    return true;
  }
  private async type(text: string) {
    const own = /^\/[\w:-]+/.test(text);
    this.talk = sent(this.talk!, text, Date.now());
    for (let i = 0; i < 100 && !this.term.modes.bracketedPasteMode; i++) await new Promise((r) => setTimeout(r, 100)); // it is still starting
    this.send(own ? text : `\x1b[200~${text.replace(/\x1b/g, "")}\x1b[201~`);
    await new Promise((r) => setTimeout(r, 150));
    this.send("\r");
    if (!own) return;
    // Claude Code's own commands, such as /model, don't reach its hooks. Most show something to choose from.
    const before = this.talk;
    await new Promise((r) => setTimeout(r, 900));
    if (!this.talk?.items.some((i) => i.kind === "you" && i.sent && i.text === text)) return;
    const heard = this.talk.items.length !== before?.items.length;
    this.talk = unsent(this.talk, text);
    if (heard || !this.running || this.own) return;
    this.showOwn(true);
    this.visit = true;
    this.say(`${text.split(" ")[0]} is on Claude Code's own screen. ${keysOf("view")} comes back here`);
  }

  /** Asks Claude Code for its next mode, and reads which it is from the foot of its screen. */
  async nextMode() {
    if (this.acp) {
      const p = this.talk?.picks?.find((x) => x.kind === "mode");
      if (p) await this.acp.pick(p.id, p.all[(p.all.findIndex(([v]) => v === p.now) + 1) % p.all.length][0]);
      return;
    }
    if (dialogOn(this.foot)) return;
    this.send("\x1b[Z");
    await new Promise((r) => setTimeout(r, 250));
    const foot = this.foot;
    if (this.talk) this.talk = { ...this.talk, mode: modeOn(foot) ?? "default" };
  }

  private visit = false; // its own screen is in front only for a command that shows something there
  showOwn(on: boolean) {
    if (this.acp) return this.say("Antigravity has no original screen in this conversation. Settings → Assistant can bring its own back");
    this.own = on;
    this.visit = false;
    flushSync(); // what is covered can't take the keyboard
    if (this.front) this.focus();
  }

  /** The last lines on Claude Code's screen. */
  private get foot() {
    const b = this.term.buffer.active, out: string[] = [];
    for (let y = b.baseY + this.term.rows - 1; y >= b.baseY && out.length < 5; y--) { const l = b.getLine(y)?.translateToString(true) ?? ""; if (l.trim()) out.push(l); }
    return out.join("\n");
  }
  private dialogs = 0;
  private lookForDialog() {
    const t = this.talk;
    if (!t || this.acp || t.asks.length) { this.dialogs = 0; return; }
    if (this.visit && this.dialogs && !dialogOn(this.foot)) this.showOwn(false);
    this.dialogs = dialogOn(this.foot) ? this.dialogs + 1 : 0;
    if (this.dialogs === 2 && !t.elsewhere) this.talk = { ...t, elsewhere: DIALOG };
    else if (!this.dialogs && t.elsewhere) this.talk = { ...t, elsewhere: "" };
  }

  /** What a view needs to sit in another scrolling box than the session's page. */
  frameIn(page: HTMLElement, resized: () => void) {
    const self = this;
    for (const v of ["--track", "--row"]) page.style.setProperty(v, this.page.style.getPropertyValue(v));
    return { page, resized, get cw() { return self.cw; }, get ch() { return self.ch; }, get cols() { const c = getComputedStyle(page); return Math.max(20, Math.floor((page.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)) / self.cw)); } };
  }

  get remote() { return this.target.kind !== "local"; }
  get conn() { return this.target.kind === "saved" ? this.target.conn : undefined; }
  /** The program that signs in. A saved command has no sign-in Relay can recognise. */
  get through(): "" | "ssh" | "aws" { return this.target.kind === "host" || this.conn?.protocol === "ssh" || this.tunnel && this.conn!.jump ? "ssh" : this.conn?.protocol === "ssm" || this.tunnel && this.conn!.instance ? "aws" : ""; }
  /** It keeps a port open and has no prompt, so it stays out of sight unless it needs something. */
  get tunnel() { return this.conn?.protocol === "tunnel"; }
  get database() { return this.conn?.protocol === "postgres"; }
  private waits = $state(false); // a program in front has turned the echo off
  get asks() { return this.phase === "connecting" && (!!this.asking || this.waits); }
  private ups: ((up: boolean) => void)[] = [];
  private isUp(up: boolean) { for (const f of this.ups.splice(0)) f(up); }
  /** Whether it comes up, once that is known. */
  up(): Promise<boolean> { return this.phase === "live" ? Promise.resolve(true) : new Promise((res) => this.ups.push(res)); }
  onUp?: () => void;
  private upAt = 0;
  get name() { return this.target.kind === "saved" ? this.target.conn.name : this.target.kind === "host" ? this.target.host : this.target.kind === "signin" ? "AWS sign-in" : ""; }
  /** The machine the shell in front is on; empty for this one. */
  get where() { return this.away || this.name; }
  /** The server the question about blocks is about. */
  get server() { return this.dialled || this.name; }
  private get consent() { return this.dialled || this.target.kind === "host" ? `ssh:${this.server}` : this.conn?.id ?? ""; }
  get running() { return !!this.command; }
  get heading() { return this.conn ? this.conn.run : this.target.kind === "signin" ? `aws sso login${this.target.conn.awsProfile ? ` --profile ${this.target.conn.awsProfile}` : ""}` : this.target.kind === "host" ? `ssh ${this.target.host}` : ""; }

  // --- starting --------------------------------------------------------------------------------

  async open(page: HTMLElement) {
    this.page = page;
    this.records = page.querySelector(".records")!;
    this.live = page.querySelector(".live")!;
    this.host = page.querySelector(".host")!;
    this.actions = this.makeActions();
    this.near = new IntersectionObserver((es) => { for (const e of es) this.show(e.target as HTMLElement, e.isIntersecting); }, { root: page, rootMargin: "2000px 0px" });
    await Promise.all(["400", "500", "700"].map((w) => document.fonts.load(`${w} 13px "Geist Mono"`)));
    if (this.gone) return;
    const term = this.term = new Terminal({ scrollback: LIVE_LINES, allowProposedApi: true, fontFamily: fontFamily(), drawBoldTextInBrightColors: false, macOptionIsMeta: settings.optionIsMeta, macOptionClickForcesSelection: true });
    term.open(this.host);
    this.visible = true;
    this.look();

    this.recorder = new Recorder(term, {
      prompt: (r) => this.addRecord(r),
      ready: () => {
        this.integrated = this.due = true;
        this.plain = false;
        this.onReady?.();
      },
      started: (r) => this.started(r),
      piece: (r, p) => this.addPiece(r, p),
      finished: (r) => this.finished(r),
      cleared: () => this.clear(),
      wiped: () => { this.records.style.paddingBottom = `${Math.max(0, page.clientHeight - this.ch * 5)}px`; this.follow(true); },
      busy: (on) => { this.busy = on; if (!on) queueMicrotask(() => this.fit()); },
    });
    this.recorder.host = this.name;
    this.recorder.now = () => this.clock || Date.now();
    // ssh prints this once it has logged in (see ssh's LocalCommand in Go); the terminal swallows it.
    term.parser.registerOscHandler(7771, (d) => { if (d === "auth") this.loggedIn(); else if (d === "suggests") this.ownHints = true; else if (d.startsWith("past;")) { const r = this.recorder.cur, place = r && this.recorder.prompting ? this.placeOf(r) : ""; if (place) learn(place, past(d.slice(5))); } return true; });
    term.onData((d) => this.typed(d));
    this.ghost.className = "ghost";
    this.ghost.setAttribute("aria-hidden", "true");
    this.host.append(this.ghost);
    term.attachCustomKeyEventHandler((e) => !this.takesHint(e));
    term.onBell(() => this.rang());
    page.addEventListener("paste", (e) => this.pasting(e), true);
    term.onBinary((d) => this.raw(Uint8Array.from(d, (c) => c.charCodeAt(0))));
    term.onResize(({ cols, rows }) => this.past || this.tell({ t: "resize", c: cols, r: rows }));
    term.onWriteParsed(() => this.queue());
    term.buffer.onBufferChange((b) => {
      this.full = b.type === "alternate";
      page.classList.toggle("full", this.full);
      this.cover();
      setTimeout(() => { this.fit(); this.layout(); }); // not from inside the parser
    });
    this.events();
    this.linkLines();
    this.linkEvents(page);
    this.resizer = new ResizeObserver(() => this.fit());
    this.resizer.observe(page);
    this.tick = window.setInterval(() => this.everySecond(), 1000);
    if (this.start.rest) { this.phase = "ended"; this.ending = { why: "rest" }; this.opening = false; }
    else this.connect(this.start.attach);
    if (this.front && !this.start.behind) this.focus();
  }

  // --- a terminal that keeps running without the page ------------------------------------------------------

  kept = $state(""); // what the engine calls it; empty where it ends with the window
  opening = $state(false); // in the background, and not drawn yet: it has to be laid out until it is
  private past = false; // what it printed before is being drawn: nothing may answer, ring or run
  private clock = 0;
  private pos = 0; // how much of what it ever printed has been drawn
  private missed: "" | "done" | "failed" = ""; // finished while no page was there
  private wasAway = false;
  private early = ""; // typed while the past was still being drawn
  private declined = false;
  private due = false; // a place to begin again at has been reached
  private noted = 0;

  get tabbed(): Tab { const t = this.target; return { kind: t.kind, conn: "conn" in t ? t.conn.id : undefined, host: t.kind === "host" ? t.host : undefined }; }

  /** Leaves something to be told again when this is drawn from what was printed. */
  private note(note: Note, mark = false) { if (this.kept && !this.past) this.tell({ t: "note", at: this.pos, mark, note }); }
  private noteThen(note: Note) { this.term.write("", () => this.note(note)); } // after what is being drawn now
  private drew(n: number) {
    this.pos += n;
    if (this.recorder.pouring) this.recorder.run();
    if (this.past || !this.kept || !(this.due && this.recorder.blank) && this.pos - this.noted < 1 << 20) return;
    const p = this.recorder.place;
    if (!p) return;
    this.due = false;
    this.noted = this.pos;
    this.note({ at: { ...p, full: this.full, authed: this.authed, agreed: this.agreed, plain: this.plain } }, true);
  }

  private told(m: { t: string; at?: number; c?: number; r?: number; mark?: boolean; note?: Note }) {
    if (this.gone) return; // closed while its past was being drawn
    if (m.t === "at") {
      const first = !this.clock;
      this.clock = m.at!;
      if (first && this.remote && !this.pos) this.recorder.begin(this.heading);
    } else if (m.t === "size") { if (this.past) this.term.resize(Math.max(20, m.c!), Math.max(5, m.r!)); }
    else if (m.t === "note") this.reread(m.note ?? {});
    else if (m.t === "away") { this.wasAway = true; this.missed = ""; }
    else if (m.t === "live") {
      this.past = false;
      this.clock = 0;
      this.fit(true);
      this.tell({ t: "resize", c: this.term.cols, r: this.term.rows });
      this.follow(true);
      if (this.start.behind) this.unseen = this.missed;
      this.opening = false;
      const early = this.early;
      this.early = "";
      if (early) this.typed(early);
    }
  }
  private reread(n: Note) {
    if (n.at) {
      if (this.recorder.cur || this.recs.length || !this.pos) return; // only where the beginning is gone
      this.recorder.resume(n.at);
      this.authed = !!n.at.authed; this.agreed = !!n.at.agreed; this.plain = this.declined = !!n.at.plain;
      if (this.authed) this.phase = "live";
      if (n.at.full) this.term.write("\x1b[?1049h");
      return;
    }
    if (n.cut !== undefined) { this.recorder.cutHere(n.cut); this.agreed ||= !!n.agreed; this.offer = this.plain = false; }
    if (n.authed) this.loggedIn();
    if (n.plain) { this.offer = false; this.plain = this.declined = true; }
    if (n.clear) this.clear();
    if (n.by && n.by in agents) { const r = meant(this.recorder, this.recs, n.command ?? "") as Rec | undefined; if (r) { this.by.set(r, n.by); this.caption(r); } }
  }

  connect(attach = "") {
    this.past = !!attach;
    this.kept = this.missed = this.early = "";
    this.clock = this.pos = this.noted = 0;
    this.declined = this.wasAway = false;
    this.ending = undefined;
    this.authed = this.needed = this.offer = this.integrated = this.plain = false;
    this.recorder.marked = false;
    this.asking = undefined;
    this.ownHints = false;
    if (!this.remote && settings.suggest) ask<string[]>("history", settings.shell).then((h) => learn("", h), () => {});
    this.waits = false;
    this.phase = this.through || this.tunnel ? "connecting" : this.remote ? "live" : "starting";
    this.tab = `${this.id}.${++dialsMade}`;
    this.card = this.saving = this.gift = undefined;
    this.prompt = this.held = 0; this.lastFill = this.remoteAt = "";
    const q = new URLSearchParams({ token, tab: this.tab, kind: this.target.kind, cols: String(this.term.cols), rows: String(this.term.rows), about: JSON.stringify(this.tabbed) });
    if (attach) q.set("attach", attach);
    if (this.start.cwd) q.set("cwd", this.start.cwd);
    if (this.target.kind === "saved" || this.target.kind === "signin") q.set("id", this.target.conn.id);
    if (this.target.kind === "host") q.set("host", this.target.host);
    if (!settings.hidden.agent) q.set("agent", "1");
    if (settings.keepPrompt) q.set("keep", "1");
    if (settings.shell) q.set("shell", settings.shell);
    if (this.remote && !attach) this.recorder.begin(this.heading);
    if (this.tunnel) this.watchTunnel();
    else if (this.through === "aws") this.atPrompt(() => this.phase === "connecting", false, () => this.loggedIn()); // aws doesn't say when it is in
    if (this.conn?.protocol === "command") {
      this.quiet = performance.now();
      this.atPrompt(() => this.phase === "live" && !this.recorder.marked, false, () => this.loggedIn());
    }
    const ws = this.ws = new WebSocket(`${socketBase}/pty?${q}`);
    ws.binaryType = "arraybuffer";
    let unacked = 0, ended = false;
    // Timers run only while there is something to say: an idle window should cost nothing.
    let flush = 0;
    const ack = () => { clearTimeout(flush); flush = 0; if (unacked) { this.tell({ t: "ack", n: unacked }); unacked = 0; } };
    // The program's end is acted on only after everything it printed has been drawn.
    const end = (code: number, message = "") => { if (!ended) { ended = true; this.term.write("", () => void this.ended(code, message)); } };
    ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        const m = JSON.parse(e.data);
        if (m.t === "hello") { if (!attach) this.opening = false; this.kept = m.id ?? ""; this.pos = this.noted = m.at ?? 0; if (!this.remote) { this.phase = "live"; this.plain = !m.integrated; } }
        else if (m.t === "prompt") void this.prompted(m.n ?? 0);
        else if (m.t === "held") this.heard(m.n ?? 0, !!m.worked);
        else if (m.t === "exit") end(m.code);
        else if (m.t === "failed") end(-1, m.error);
        else this.term.write("", () => this.told(m)); // in its place among what was printed
        return;
      }
      const data = new Uint8Array(e.data as ArrayBuffer);
      this.printedAt = Date.now();
      for (let i = 0; i < data.length; i += WRITE_MAX) {
        const part = data.subarray(i, i + WRITE_MAX);
        this.term.write(part, () => { this.drew(part.length); unacked += part.length; if (unacked >= ACK_BATCH) ack(); else flush ||= window.setTimeout(ack, 50); });
      }
    };
    ws.onclose = () => { clearTimeout(flush); if (this.ws === ws) end(-1, "Relay lost contact with this session."); };
  }

  dispose() {
    this.gone = true;
    this.stopReading();
    clearTimeout(this.holdEnds); clearTimeout(this.flooding);
    this.unlink?.();
    this.actionAnswer?.(false);
    this.evictChat?.();
    for (const done of this.ends.values()) done();
    this.isUp(false);
    clearInterval(this.tick);
    clearTimeout(this.noticeEnds);
    clearTimeout(this.remoteWait);
    this.tell({ t: "close" }); // or it would run on without a tab
    const ws = this.ws;
    this.ws = undefined;
    ws?.close();
    this.resizer?.disconnect();
    this.near?.disconnect();
    for (const s of this.shown.values()) s.remove(); // a view that stays mounted would keep the whole session
    this.shown.clear();
    drawn = drawn.filter((s) => s !== this);
    this.term?.dispose();
  }

  private raw(d: Uint8Array) { if (!this.past && this.ws?.readyState === WebSocket.OPEN) this.ws.send(d as Uint8Array<ArrayBuffer>); }
  private tell(m: object) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  send(d: string) { this.raw(this.enc.encode(d)); }

  /** Types as if at the terminal, even when a prompt card has the keyboard. */
  typeThrough(d: string) { this.focus(); this.typed(d); }
  private typed(d: string) {
    // Answers the terminal gives by itself, such as its cursor position, are not typing.
    const answer = /^\x1b\[[?>\d;]*[Rcn]$/.test(d) || d.startsWith("\x1b]");
    if (this.past) { if (!answer) this.early += d; return; }
    if (!answer) {
      if (this.pending) this.actionAnswer?.(false); // typing goes to the terminal, as with a password card
      if (this.phase === "connecting") this.needed = true;
      if (this.offer && d.includes("\r")) this.passOver();
      // Answered on Claude Code's own screen: it doesn't say so until what it asked about is done.
      if (this.talk?.asks.length && /^(\r|\x1b|[1-9yn])$/i.test(d)) for (const a of this.talk.asks) this.decide(a.id);
      this.card = undefined;
      this.echoed = false;
      if (this.running) this.release();
      this.lookups++;
      this.follow();
      if (d.includes("\r")) this.sending();
    }
    this.send(d);
  }

  /** psql doesn't say that a statement has begun. One that brings no prompt at once is running. */
  private sending() {
    if (!this.database || !this.integrated || this.running) return;
    const r = this.recorder.cur;
    this.recorder.enter();
    setTimeout(() => { if (!this.gone && this.recorder.cur === r) this.recorder.run(); }, 150);
  }

  bell = $state(0); // when it last rang, for the tab's flash
  private rang() {
    const t = Date.now();
    if (this.past || settings.bell === "off" || t - this.bell < 500) return;
    this.bell = t;
    setTimeout(() => { if (this.bell === t) this.bell = 0; }, 600);
    if (settings.bell === "sound") beep();
  }

  pasted = $state(""); // several lines that wait for a yes
  /** A shell that marks pastes shows them first. Anything else would run every line as it arrives. */
  private pasting(e: ClipboardEvent) {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!settings.askPaste || this.full || this.term.modes.bracketedPasteMode || !this.host.contains(e.target as Node) || !/[\r\n]./.test(text.trimEnd())) return;
    e.preventDefault(); e.stopPropagation();
    this.pasted = text;
  }
  paste() { const t = this.pasted; this.pasted = ""; this.term.paste(t); this.focus(); }

  // --- ssh -------------------------------------------------------------------------------------

  private loggedIn() {
    if (this.authed) return;
    this.authed = true;
    this.noteThen({ authed: true });
    this.asking = undefined;
    this.judged(true);
    if (this.tunnel) this.upAt = Date.now(); else this.attempt = 0;
    this.phase = "live";
    if (this.recorder.cur) this.recorder.cur.startedAt = this.since = this.recorder.now();
    this.quiet = performance.now();
    if (this.tunnel) { this.isUp(true); if (!this.past) this.onUp?.(); return; }
    if (this.conn?.blocks === "off" && !this.agreed) { this.plain = true; return; }
    const always = this.agreed || settings.blocks[this.consent] || this.conn?.blocks === "on";
    if (!always && settings.remote === "never") { this.plain = true; return; }
    this.whenPrompted(always || settings.remote === "always", () => this.phase === "live" && !this.recorder.marked, true);
  }

  /** ssh says when it has logged in, and by then the port is open. aws prints it, and a command has only the port. */
  private watchTunnel() {
    const { jump, instance, port } = this.conn!, tab = this.tab;
    if (jump) return;
    let asking = false;
    const wait = setInterval(() => {
      if (this.gone || this.tab !== tab || this.phase !== "connecting") return clearInterval(wait);
      if (this.past || asking) return;
      if (instance) { if (/Waiting for connections/.test(this.tail())) this.loggedIn(); return; }
      asking = true;
      void ask<boolean>("answers", port).then((yes) => { asking = false; if (yes && this.tab === tab && this.phase === "connecting") this.loggedIn(); }, () => { asking = false; });
    }, 400);
  }

  /** An ssh command typed at a prompt: ssh doesn't say when it has logged in, so only a prompt will do. */
  private dial(r: Rec) {
    this.quiet = performance.now();
    // Another user's shell on a machine where blocks are on: they were asked for, so they stay on.
    if (switches(r.command)) return this.whenPrompted(true, () => this.recorder.cur === r, false);
    this.dialled = dials(r.command);
    if (!this.dialled) return;
    if (!this.remote && !this.away) this.firstHop = this.dialled;
    const always = settings.blocks[this.consent];
    if (!always && settings.remote === "never") return;
    this.whenPrompted(always || settings.remote === "always", () => !!this.dialled && this.recorder.cur === r, false);
  }

  /** The server's greeting is done once the cursor rests after some text and nothing more arrives. */
  private whenPrompted(always: boolean, still: () => boolean, loggedIn: boolean, first = true) {
    this.atPrompt(still, loggedIn, (line) => {
      if (this.declined) { this.plain = true; return; }
      if (always && prompts(line)) void this.turnOnBlocks(false);
      else { this.offer = true; this.again = first ? () => this.whenPrompted(always, still, false, false) : undefined; this.layoutSoon(); }
    });
  }

  private atPrompt(still: () => boolean, anyLine: boolean, then: (line: string) => void) {
    const wait = setInterval(() => {
      if (this.gone || !still()) return clearInterval(wait);
      if (this.past || performance.now() - this.quiet < 700 || this.full) return;
      const b = this.term.buffer.active, line = b.getLine(b.baseY + b.cursorY)?.translateToString(true, 0, b.cursorX) ?? "";
      if (!line.trim() || (!anyLine && !prompts(line))) return;
      clearInterval(wait);
      then(line);
    }, 100);
  }

  async turnOnBlocks(always: boolean) {
    if (always) { settings.blocks[this.consent] = true; save(); }
    const r = this.recorder.cur, dialled = this.dialled;
    this.offer = this.plain = false;
    if (!dialled) this.agreed = true;
    const { line } = await ask<{ line: string }>("blocks", settings.suggest);
    if (this.recorder.cur !== r) return; // ssh ended meanwhile: this would reach another shell
    this.note({ cut: dialled, agreed: !dialled });
    this.recorder.cutHere(dialled);
    this.send(line + "\r");
    this.focus();
  }

  asking: Question | undefined = $state.raw(); // what the login waits for, drawn beside ssh's own words
  /** Types the answer to ssh's question about an unknown key. The question has to be on screen still. */
  trust() {
    if (this.phase !== "connecting" || question(this.tail())?.kind !== "host") return;
    this.asking = undefined;
    this.send("yes\r");
    this.focus();
  }
  private tail(lines = 40): string {
    const b = this.term.buffer.active, end = b.baseY + b.cursorY;
    let text = "";
    for (let y = Math.max(0, end - lines); y <= end; y++) { const l = b.getLine(y); text += `${l?.isWrapped || !text ? "" : "\n"}${l?.translateToString(!b.getLine(y + 1)?.isWrapped) ?? ""}`; }
    return text;
  }

  notice = $state("");
  private noticeEnds = 0;
  /** A short message over the page, gone after a moment. */
  say(text: string) { this.notice = text; clearTimeout(this.noticeEnds); this.noticeEnds = window.setTimeout(() => { this.notice = ""; }, 2500); }

  private again?: () => void;
  /** Typing on past the question isn't an answer, so it is asked once more at the next prompt. */
  private passOver() {
    const again = this.again;
    this.again = undefined;
    if (!again) return this.declineBlocks();
    this.offer = false;
    this.quiet = performance.now();
    again();
  }
  declineBlocks() { this.note({ plain: true }); this.offer = false; this.plain = true; this.focus(); }

  private async ended(code: number, message: string) {
    if (this.gone) return;
    this.endTalk(this.recorder.cur);
    const refused = refusal(this.tail(), this.through === "aws");
    await this.recorder.end(code);
    this.command = this.away = this.user = this.dialled = this.kept = "";
    this.past = this.opening = false; this.clock = 0;
    this.offer = this.plain = false;
    this.asking = this.card = this.saving = this.gift = undefined;
    const was = this.phase;
    this.phase = "ended";
    if (this.authed) this.droppedAt = Date.now();
    if (!this.remote) this.ending = message ? { why: "failed", code, message } : { why: "exited", code };
    else if (!this.authed && this.attempt && !message && !this.needed && refused.why === "reach") this.drop(); // still unreachable: the next try waits longer
    else if (!this.authed && (message || this.through || this.tunnel)) this.ending = { why: "failed", code, message, refused };
    else if (this.tunnel && this.authed) { if (Date.now() - this.upAt > 30_000) this.attempt = 0; this.drop(); } // switched on, it should stay on; one that keeps falling over is given up
    else if (code === 255 && was === "live" && this.through === "ssh") this.drop();
    else this.ending = { why: "closed", code };
    this.waits = false;
    if (this.tunnel) {
      const e = this.ending as End, again = e.why === "dropped" && e.left > 0;
      if (!again) { this.isUp(false); if (this.authed && !this.visible) this.notifyAgent?.("Tunnel closed", this.name, "Turn it on again in the sidebar", true); }
    } else if (!this.visible) this.unseen = code ? "failed" : "done";
    this.layoutSoon();
  }

  /** Tries again by itself only when the login asked for nothing. */
  private drop() {
    const left = this.needed || this.attempt >= settings.retries ? 0 : RETRIES[Math.min(this.attempt, RETRIES.length - 1)];
    this.ending = { why: "dropped", at: this.droppedAt, attempt: this.attempt + 1, left };
  }

  stopRetrying() { if (this.ending?.why === "dropped") { this.ending.left = 0; this.attempt = 0; } }
  retry(byItself = false) {
    if (this.phase !== "ended") return;
    const typing = /^(INPUT|BUTTON)$/.test(document.activeElement?.tagName ?? "");
    const counting = this.ending?.why === "dropped" && this.ending.left > 0;
    this.attempt = byItself || counting ? this.attempt + 1 : 0;
    this.term.reset();
    this.connect();
    this.follow();
    if (this.front && (!byItself || !typing)) this.focus(); // a reconnect must not take the keyboard from a dialog
  }

  private everySecond() {
    if (this.running || this.phase === "connecting") this.now = Date.now();
    if (this.ending?.why === "dropped" && this.ending.left > 0 && --this.ending.left === 0) this.retry(true);
    this.lookAtLogin();
    this.lookForDialog();
    const r = this.recorder.cur;
    if (r && this.recorder.running) this.caption(r);
    this.onTick?.();
  }

  // --- records on the page -----------------------------------------------------------------------

  private addRecord(r: Rec) {
    let v = this.views.get(r);
    if (!v) {
      const el = document.createElement("section"), cap = document.createElement("div");
      el.className = "rec";
      el.tabIndex = -1;
      cap.className = "cap";
      el.append(cap);
      v = { el, cap, chunks: [] };
      this.views.set(r, v);
      const before = this.recorder.cur && this.recorder.cur !== r ? this.views.get(this.recorder.cur)?.el : undefined; // printed before it
      this.records.insertBefore(el, before ?? null);
      el.addEventListener("mouseenter", () => { if (!this.focused) this.offerActions(r); });
      el.addEventListener("focusin", () => { if (this.focused !== r) this.focusRecord(r); });
    }
    if (r.kind === "command") { this.cwd = r.cwd; this.away = r.host === this.name ? "" : r.host; this.user = r.user; v.el.classList.add("waiting"); }
    this.caption(r);
    this.layout();
  }

  private started(r: Rec) {
    const v = this.views.get(r)!;
    v.el.classList.remove("waiting");
    v.el.setAttribute("aria-label", r.command || "Output");
    v.el.setAttribute("role", "region");
    const cmd = document.createElement("div");
    cmd.className = "cmd";
    cmd.textContent = r.command;
    v.el.append(cmd);
    this.records.style.paddingBottom = "";
    this.command = r.command;
    this.since = r.startedAt;
    if (r.kind === "command") this.expecting?.(r);
    if (r.kind === "command" && !this.by.has(r)) this.clearExplain?.();
    this.nextLook = 3;
    this.stopReading();
    this.holdTo = r.kind === "command" && this.integrated && !this.past && settings.views === "auto" ? 0 : -1;
    if (r.kind === "command" && !this.database && settings.views !== "never") this.reader = new Reader(this.term, this.recorder);
    if (r.kind === "command") { this.untouched = false; this.dial(r); }
    this.caption(r);
    this.layout();
  }

  private addPiece(r: Rec, p: Piece) {
    const el = document.createElement("div");
    el.className = "chunk";
    this.blocks.set(el, p);
    this.size(el, p);
    this.views.get(r)!.chunks.push(el); // they join the page together, when the terminal is emptied
  }

  private finished(r: Rec) {
    const t0 = performance.now(), v = this.views.get(r)!;
    this.command = "";
    this.above = "";
    this.stopReading();
    this.release();
    if (r.kind === "command" && !this.by.has(r) && !this.forTables.has(r)) remember(this.placeOf(r), r);
    this.judged(r.exitCode === 0);
    if (this.dialled) { this.dialled = ""; this.offer = this.plain = false; }
    if (!r.command && !r.lines) { v.el.remove(); this.views.delete(r); } // `clear`
    else {
      this.caption(r);
      if (r.dropped) this.noteDropped(r);
      v.el.append(...v.chunks);
      this.recs.push(r);
      this.endTalk(r);
      this.consider(r);
      this.total += r.lines;
      // What is on screen must be there in this very frame; the observer is a frame late.
      if (this.visible) {
        this.live.style.height = `${this.ch}px`; this.liveRows = 0;
        if (this.following) this.page.scrollTop = this.page.scrollHeight;
        this.paintNear(v);
      }
      for (const c of v.chunks) this.near.observe(c);
      this.limit();
    }
    this.layout();
    if (this.past) { if (this.wasAway && r.kind === "command") this.missed = r.exitCode ? "failed" : "done"; }
    else if (!this.visible && r.kind === "command") {
      if (shouldNotify(r)) this.notify?.(r);
      if (r.duration > 2000) this.unseen = r.exitCode ? "failed" : "done";
    }
    this.last.handoverMs = performance.now() - t0;
    this.ends.get(r)?.();
    this.ends.delete(r);
    this.onFinish?.(r);
    if (!this.past) reid.finished(this, r);
  }

  private paintNear(v: View) {
    const h = this.page.clientHeight;
    for (const [c, b] of v.chunks.map((c) => [c, c.getBoundingClientRect()] as const)) if (b.height && b.bottom > 0 && b.top < h + 100) this.show(c, true);
  }

  // --- views: the same output in a shape of its own ----------------------------------------------------

  private endTalk(r?: Rec) {
    this.choice = undefined;
    const t = this.talk;
    if (!t) return;
    for (const a of t.asks) this.decide(a.id);
    ledger.end(this.run);
    const had = this.talking;
    this.leaveAgent();
    this.acp = undefined;
    if (r && t.items.length) this.talks.set(r, next(this.talk!, { tab: "", event: { hook_event_name: "SessionEnd" } }, Date.now()));
    this.talk = undefined;
    flushSync();
    if (had && this.front && (document.activeElement ?? document.body) === document.body) this.focus();
  }

  private consider(r: Rec) {
    if (this.talks.has(r)) {
      this.guesses.set(r, { kind: "agent", sure: !this.own });
      this.own = false;
      return this.guesses.get(r)!.sure ? this.view(r, "agent") : this.caption(r);
    }
    const g = guess(r), live = this.shown.has(r);
    // What ran as a log stays one, unless the reader went back to the original.
    if (live && g?.kind !== "log") return this.view(r, "log");
    if (!live && this.guesses.has(r)) return;
    if (!g) return;
    this.guesses.set(r, g);
    if (g.sure) this.view(r, g.kind); else this.caption(r);
  }

  private get frame() {
    const self = this;
    return { page: this.page, get cw() { return self.cw; }, get ch() { return self.ch; }, get cols() { return self.cols; }, resized: () => untrack(() => this.layout()) };
  }

  private nextLook = 0; // a running command is looked at again once it has printed this much
  private lastLook = 0;
  /** Shows a running command's output as a log as soon as it looks like one, and keeps it up to date. */
  private followLog() {
    const r = this.recorder.cur;
    if (!r || !this.recorder.running || r.kind !== "command" || this.full || this.busy || this.talk) return;
    const s = this.shown.get(r);
    if (s?.live) {
      const t = performance.now();
      if (t < this.lastLook) { if (!this.looking) { this.looking = true; setTimeout(() => { this.looking = false; this.queue(); }, this.lastLook - t); } return; }
      if (!s.live.update(this.following)) { this.guesses.delete(r); this.nextLook = Infinity; this.original(r); return; }
      flushSync();
      this.lastLook = performance.now() + (s.live.behind ? 250 : Math.min(250, (performance.now() - t) * 4)); // at most a fifth of the time
      if (s.live.behind) this.lookAgain(700);
      return;
    }
    const rows = this.recorder.trimmed + this.recorder.used();
    if (rows < this.nextLook || this.guesses.has(r) || settings.views !== "auto" || settings.hidden.log || settings.original[program(r.command)]) return;
    const young = 300 - (Date.now() - r.startedAt); // it may print all it has at once and then wait
    if (young > 0) { if (!this.looking) { this.looking = true; setTimeout(() => { this.looking = false; this.queue(); }, young); } return; }
    this.nextLook = rows < 10 ? 10 : rows < 50 ? 50 : Infinity;
    const b = this.term.buffer.normal, sample: string[] = [];
    for (let y = 0, n = Math.min(1000, this.recorder.used()); y < n; y++) { // a long line takes several rows
      const l = b.getLine(y), text = l?.translateToString(!b.getLine(y + 1)?.isWrapped) ?? "";
      if (l?.isWrapped && sample.length) sample[sample.length - 1] += text; else if (sample.push(text) > 200) break;
    }
    const g = detect(r.command, sample, 1);
    if (g?.kind === "log" && g.sure) this.viewLive(r);
  }
  private looking = false;
  private lookAgain(ms: number) { clearTimeout(this.flooding); this.flooding = window.setTimeout(() => { if (!this.gone) this.queue(); }, ms); }
  private flooding = 0;

  // --- reading while it runs: what matters so far, beside "running" -----------------------------------------

  facts: Fact[] = $state.raw([]);
  private reader?: Reader;
  private readLater = 0;
  private tally?: { el: HTMLElement; part: object };

  /** Reads on for a few ms, and again a little later: a flood is caught up with, never waited for. */
  private readOn() {
    const r = this.recorder.cur, age = r ? Date.now() - r.startedAt : 0;
    if (!this.reader || !r || !this.recorder.running || this.readLater || this.busy || this.gone || !this.visible) return;
    if (this.talk) return this.stopReading();
    const later = (ms: number) => { this.readLater = window.setTimeout(() => { this.readLater = 0; this.readOn(); }, ms); };
    if (this.full) return;
    if (age < 800) return later(Math.max(100, 800 - age)); // most commands are over by then
    const more = this.reader.read(5), facts = this.reader.facts(r.command, !!this.shown.get(r)?.live);
    if (JSON.stringify(facts) !== JSON.stringify(this.facts)) { const first = !this.facts.length; this.facts = facts; if (first) this.caption(r); }
    // Without more to read it sleeps until something is printed, but no more often than this.
    this.readLater = window.setTimeout(() => { this.readLater = 0; if (more || this.quiet > read) this.readOn(); }, more ? 25 : 150);
    const read = performance.now();
  }
  private stopReading() {
    clearTimeout(this.readLater); this.readLater = 0;
    this.reader?.dispose(); this.reader = undefined;
    if (this.facts.length) this.facts = [];
    if (this.tally) { this.tally.el.remove(); void unmount(this.tally.part); this.tally = undefined; }
  }
  /** Brings the next error of the running command into view. */
  nextError() {
    const y = this.reader?.nextError();
    if (y === undefined) return;
    this.leave();
    this.page.scrollTop = this.live.offsetTop + y * this.ch - this.page.clientHeight / 3;
    this.place();
    this.term.selectLines(y, y);
  }

  // A command's first output is kept back for a moment: a short one is then shown already read, without a flash of
  // the original. Only the drawing waits. The program goes on, and a question or a key pressed ends it at once.
  private holdTo = -1; // 0: nothing printed yet; -1: over
  private holdEnds = 0;
  private holding(): boolean {
    if (this.holdTo < 0 || !this.recorder.running) return false;
    const b = this.term.buffer.normal, t = performance.now();
    if (!this.holdTo) {
      if (this.recorder.used() < 2 && !b.cursorX) return false;
      this.holdTo = t + HOLD;
      this.holdEnds = window.setTimeout(() => { this.release(); this.layout(); }, HOLD);
      this.host.style.opacity = "0";
    }
    if (t < this.holdTo && !b.cursorX) return true;
    this.release();
    return false;
  }
  private release() { this.holdTo = -1; clearTimeout(this.holdEnds); if (this.host.style.opacity) { this.host.style.opacity = ""; this.layoutSoon(); } }

  // --- links: ⌘-click opens what a line points to -------------------------------------------------------------

  private recordAt(el: Element) { const at = el.closest(".rec"); return at ? [...this.views].find(([, v]) => v.el === at)?.[0] : this.recorder.cur; }
  private openLink(l: Link, r = this.recorder.cur) {
    if ("url" in l) return void ask("open", l.url).catch((e: Error) => this.say(e.message));
    if (this.remote || r?.host) return this.say(`${l.file} is on ${r?.host || this.where}. Only files on this Mac can be opened`);
    void ask("open-file", { path: l.file, line: l.line, col: l.col, cwd: r?.cwd ?? this.cwd }).catch((e: Error) => this.say(e.message));
  }
  private linkLines() {
    this.term.registerLinkProvider({ provideLinks: (row, done) => {
      const b = this.term.buffer.active, cols = this.term.cols;
      let first = row - 1, last = row - 1;
      while (first > 0 && row - first < 20 && b.getLine(first)?.isWrapped) first--;
      while (last - row < 20 && b.getLine(last + 1)?.isWrapped) last++;
      let text = "";
      const at: [number, number][] = []; // each letter's cell: a wide one takes two
      for (let y = first; y <= last; y++) {
        const l = b.getLine(y);
        for (let x = 0; l && x < cols; x++) { const c = l.getCell(x); if (!c || !c.getWidth()) continue; for (const ch of [...(c.getChars() || " ")].join("").split("")) { text += ch; at.push([x + 1, y + 1]); } }
      }
      const spot = (i: number) => ({ x: at[i][0], y: at[i][1] });
      done(linksIn(text).map((l) => ({ text: text.slice(l.from, l.to), range: { start: spot(l.from), end: spot(l.to - 1) }, activate: (e: MouseEvent) => { if (e.metaKey) this.openLink(l); } })));
    } });
  }
  private linkEvents(page: HTMLElement) {
    let x = 0, y = 0, on = false;
    const mark = (meta: boolean) => {
      const hit = meta && !this.full ? linkUnder(x, y, this.records) : undefined;
      if (!hit && !on) return;
      on = !!hit;
      CSS.highlights?.set("link", new Highlight(...(hit ? [hit.range] : [])));
      page.classList.toggle("linked", on);
    };
    page.addEventListener("mousemove", (e) => { x = e.clientX; y = e.clientY; if (e.metaKey || on) mark(e.metaKey); }, { passive: true });
    page.addEventListener("mouseleave", () => mark(false));
    const key = (e: KeyboardEvent) => { if (e.key === "Meta" && this.visible) mark(e.type === "keydown"); };
    addEventListener("keydown", key); addEventListener("keyup", key);
    const blur = () => mark(false);
    addEventListener("blur", blur);
    this.unlink = () => { removeEventListener("keydown", key); removeEventListener("keyup", key); removeEventListener("blur", blur); };
    page.addEventListener("click", (e) => {
      if (!e.metaKey || this.full || (e.target as Element).closest("a")) return;
      const hit = linkUnder(e.clientX, e.clientY, this.records);
      if (!hit) return;
      e.preventDefault(); e.stopPropagation();
      this.openLink(hit.link, this.recordAt(e.target as Element));
    }, true);
  }
  private unlink?: () => void;

  private viewLive(r: Rec) {
    const live = new LiveLog(this.term, this.recorder), v = this.views.get(r)!;
    if (!live.update(true)) return;
    const s = showLive(live, this.frame, () => this.focus());
    this.shown.set(r, s);
    this.guesses.set(r, { kind: "log", sure: true });
    v.el.classList.add("viewing");
    v.el.append(s.el);
    flushSync();
    this.layout();
  }

  view(r: Rec, kind: ViewKind, done: (ok: boolean) => void = () => {}) {
    const v = this.views.get(r);
    if (!v) return;
    if (r === this.recorder.cur) { if (kind === "log") this.viewLive(r); return done(kind === "log"); }
    const put = (s: Shown | undefined) => {
      if (s && !this.views.has(r)) return s.remove();
      if (!s) { // it only looked like one
        if (this.guesses.get(r)?.kind === kind) this.guesses.delete(r);
        this.caption(r);
        return done(false);
      }
      const above = !this.following && v.el.getBoundingClientRect().bottom < 0 ? v.el.offsetHeight : 0;
      this.shown.get(r)?.remove();
      this.shown.set(r, s);
      this.guesses.set(r, { kind, sure: true });
      v.el.classList.add("viewing");
      v.el.append(s.el);
      flushSync();
      this.caption(r);
      if (this.acting === r) this.offerActions(r);
      this.layout();
      if (above) this.page.scrollTop += v.el.offsetHeight - above;
      done(true);
    };
    const talk = this.talks.get(r);
    if (kind === "agent") return put(talk && showTalk(talk, this.frame));
    let prevLines: string[] | undefined;
    if (kind === "read") {
      const idx = this.recs.indexOf(r);
      for (let i = idx - 1; i >= 0; i--) {
        const p = this.recs[i];
        if (p.kind === "command" && p.command === r.command && p.pieces.length) { prevLines = p.pieces.map((x) => x.text).join("\n").split("\n"); break; }
      }
    }
    showView(r, kind, this.frame, () => this.focus(), put, () => this.gone || !this.views.has(r), this.shown.get(r)?.live?.filter, prevLines, (a) => void this.runAction(a).catch((e: Error) => this.say(e.message)));
  }

  original(r: Rec) {
    const v = this.views.get(r), s = this.shown.get(r);
    if (!v || !s) return;
    if (s.kind === "read") recordMisread(program(r.command), "read");
    this.shown.delete(r);
    s.remove();
    v.el.classList.remove("viewing");
    v.chunks.forEach((c, i) => { if (!c.firstChild) this.size(c, r.pieces[i]); });
    this.paintNear(v);
    if (this.acting === r) this.offerActions(r);
    this.layout();
  }

  toggleView(r?: Rec) {
    if (!r && this.talk) return this.showOwn(!this.own);
    if (!r && this.browsing) return this.showTables(false);
    this.flip(r);
  }
  private flip(r = this.focused ?? (this.recorder.cur && this.guesses.has(this.recorder.cur) ? this.recorder.cur : this.subject)) {
    if (!r) return;
    const g = this.guesses.get(r);
    if (this.shown.has(r)) this.original(r);
    else if (g) this.view(r, g.kind);
  }

  alwaysOriginal(r: Rec) {
    settings.original = { ...settings.original, [program(r.command)]: true };
    save();
    this.original(r);
  }

  private noteDropped(r: Rec) {
    const v = this.views.get(r)!;
    let el = v.el.querySelector<HTMLElement>(".dropped");
    if (!el) { el = document.createElement("div"); el.className = "dropped"; v.el.querySelector(".cmd")?.after(el); }
    const b = document.createElement("b");
    b.textContent = `${count(r.dropped)} earlier lines were dropped`;
    el.replaceChildren(b, " to keep this session within its limit");
  }

  /** The oldest output goes first once the tab holds too much. */
  private limit() {
    const cut = new Set<Rec>();
    while (this.total > settings.lines && this.recs.length) {
      const r = this.recs[0], v = this.views.get(r)!, p = r.pieces.shift();
      if (p) {
        const c = v.chunks.shift()!;
        this.near.unobserve(c);
        c.remove();
        r.lines -= p.lines; r.dropped += p.lines; this.total -= p.lines;
        this.original(r); this.guesses.delete(r);
        cut.add(r);
      } else { this.forget(r); v.el.remove(); this.views.delete(r); this.recs.shift(); cut.delete(r); }
    }
    for (const r of cut) this.noteDropped(r);
  }

  private forget(r: Rec) { this.shown.get(r)?.remove(); this.shown.delete(r); this.guesses.delete(r); this.talks.delete(r); this.by.delete(r); }

  clear() {
    this.note({ clear: true });
    for (const r of this.recs) { this.forget(r); for (const c of this.views.get(r)!.chunks) this.near.unobserve(c); this.views.get(r)!.el.remove(); this.views.delete(r); }
    this.recs = []; this.total = 0; this.matches = []; this.match = -1;
    this.focused = undefined;
    this.layout();
  }

  private caption(r: Rec) {
    const v = this.views.get(r);
    if (!v) return;
    const going = this.recorder.cur === r && this.recorder.running, for_ = Date.now() - r.startedAt;
    const parts: string[] = [];
    let fail = "";
    if (r.kind === "startup") parts.push("");
    else if (r.kind === "login") {
      if (going) parts.push(this.authed ? `${this.name} · connected ${elapsed(for_)}` : `Connecting to ${this.name} · ${elapsed(for_)}`);
      else { if (r.exitCode) fail = `Exited with code ${r.exitCode}`; parts.push(this.name, duration(r.duration)); }
    } else {
      if (r.exitCode) fail = `Exited with code ${r.exitCode}`;
      if (r.kind === "background") parts.push("Printed by a background job");
      if (this.by.has(r)) parts.push(`Run by ${agents[this.by.get(r)!].name}`);
      if (this.forTables.has(r)) parts.push("Run for the tables");
      if (r.host || r.user) parts.push([r.user, r.host].filter(Boolean).join("@"));
      parts.push(r.cwd);
      if (this.database && this.conn!.production) parts.push("production");
      if (r.branch) parts.push(!this.database ? `\0${r.branch}` : r.branch === "!" ? "in a failed transaction" : "in a transaction");
      if (going && for_ >= 1000) parts.push(`running ${elapsed(for_)}`);
      else if (!going && r.kind === "command" && r.exitCode !== null) parts.push(duration(r.duration));
    }
    const span = document.createElement("span"), agent = r.kind !== "command" ? undefined : this.by.has(r) ? this.by.get(r) : agentOf(r.command);
    if (agent) span.innerHTML = mark(agent);
    let first = !fail;
    for (const part of parts.filter(Boolean)) {
      if (!first) span.append(span.textContent ? " · " : "· ");
      first = false;
      if (part[0] === "\0") span.insertAdjacentHTML("beforeend", BRANCH);
      span.append(part.replace("\0", ""));
    }
    if (going && this.facts.length && r === this.recorder.cur) {
      if (!this.tally) { const el = document.createElement("span"); this.tally = { el, part: mount(Tally, { target: el, props: { session: this } }) }; }
      // It stays where it is: one that is taken out and put back loses a click.
      if (this.tally.el.parentElement === v.cap) return v.cap.firstElementChild!.replaceWith(span);
    }
    const keep: HTMLElement[] = v.cap.contains(this.actions) ? [this.actions] : [], g = this.guesses.get(r);
    if (going && this.tally) keep.unshift(this.tally.el);
    if (g && !g.sure && !this.shown.has(r)) {
      const b = document.createElement("button");
      b.className = "offer";
      b.textContent = `Show as ${noun(g.kind)}`;
      b.addEventListener("click", () => this.view(r, g.kind));
      keep.unshift(b);
    }
    if (!fail) v.cap.replaceChildren(span, ...keep);
    else {
      const f = document.createElement("span");
      f.className = "fail";
      f.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="6" cy="6" r="5"/><path d="M4 4l4 4M8 4l-4 4"/></svg>';
      f.append(fail);
      v.cap.replaceChildren(f, span, ...keep);
    }
  }

  // Only blocks near the screen hold text in the page; the rest are empty boxes of the right height.
  private show(el: HTMLElement, on: boolean) {
    const p = this.blocks.get(el);
    if (!p || on === !!el.firstChild) return;
    if (on) {
      draw(el, p);
      el.style.height = "";
      if (this.matches.length) this.paintMatches();
      return;
    }
    const s = getSelection();
    if (!this.visible || s && (el.contains(s.anchorNode) || el.contains(s.focusNode))) return;
    if (el.offsetHeight) el.style.height = `${el.offsetHeight}px`; else this.size(el, p); // not laid out while a view covers it
    el.replaceChildren();
  }

  private size(el: HTMLElement, p: Piece) { el.style.height = `${rowsAt(p, this.term.cols) * this.ch}px`; }

  // --- layout: the live terminal is a window onto its own rows, placed in the page's scroll ---------

  /** Applies theme and text size, and gives the page's text the terminal's exact cell. */
  look() {
    if (!this.term || !this.visible) return;
    this.looked = drawing();
    const css = getComputedStyle(document.documentElement), v = (n: string) => css.getPropertyValue(n).trim();
    const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
    const theme: Record<string, string> = { background: v("--bg"), foreground: v("--body"), cursor: v("--text"), cursorAccent: v("--bg"), selectionBackground: v("--selbg") };
    names.forEach((n, i) => { theme[n] = v(`--ansi-${i}`); theme["bright" + n[0].toUpperCase() + n.slice(1)] = v(`--ansi-${i + 8}`); });
    const o = this.term.options;
    o.theme = theme;
    o.macOptionIsMeta = settings.optionIsMeta;
    o.fontFamily = fontFamily();
    o.fontSize = 13 * settings.scale;
    o.lineHeight = 1;
    if (!this.gl) try {
      this.gl = new WebglAddon();
      this.gl.onContextLoss(() => { this.gl?.dispose(); this.gl = undefined; });
      this.term.loadAddon(this.gl);
    } catch { this.gl = undefined; } // xterm draws with the DOM instead
    this.measure();
    o.lineHeight = Math.max(1, ((20 * settings.line) / 1.5 * settings.scale) / this.ch);
    this.measure();
    const probe = document.createElement("span");
    probe.textContent = "0".repeat(100);
    probe.style.cssText = "position:absolute;visibility:hidden;letter-spacing:0";
    this.page.append(probe);
    this.page.style.setProperty("--track", `${this.cw - probe.getBoundingClientRect().width / 100}px`);
    this.page.style.setProperty("--row", `${this.ch}px`);
    probe.remove();
    this.fit(true);
  }

  private measure() {
    const c = (this.term as any)._core._renderService.dimensions.css.cell;
    this.cw = c.width; this.ch = c.height;
  }

  fit(force = false) {
    if (this.busy || this.past || !this.visible || !this.page.clientWidth) return;
    const css = getComputedStyle(this.full ? this.host : this.page);
    const w = this.page.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const h = this.page.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
    const cols = Math.max(20, Math.floor(w / this.cw)), rows = Math.max(5, Math.floor(h / this.ch));
    const wider = cols !== this.term.cols;
    if (wider || rows !== this.term.rows) this.term.resize(cols, rows);
    this.cols = cols;
    if ((wider || force) && !this.full) for (const r of this.recs) this.views.get(r)!.chunks.forEach((c, i) => { if (!c.firstChild) this.size(c, r.pieces[i]); });
    this.liveRows = 0;
    this.layout();
  }

  private queue() {
    this.quiet = performance.now();
    this.echoed = true;
    if (this.queued || !this.visible) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.followLog(); this.readOn(); this.lookAtLogin(); this.lookRemotely(); this.layout(); });
  }
  private lookAtLogin() {
    if (this.phase !== "connecting" || this.through !== "ssh") return;
    const q = question(this.tail());
    if (JSON.stringify(q) !== JSON.stringify(this.asking)) { this.asking = q; this.layoutSoon(); }
  }
  private layoutSoon() { requestAnimationFrame(() => this.layout()); }

  layout() {
    if (this.busy || this.full || !this.visible || !this.recorder) return;
    const hide = this.phase === "ended" || (this.phase === "starting" && !this.recorder.cur);
    const covered = this.recorder.cur && this.shown.has(this.recorder.cur); // a running log is shown by its view
    if (!covered && this.holding()) return;
    const rows = hide || covered ? 0 : this.recorder.used();
    if (rows !== this.liveRows) {
      this.liveRows = rows;
      this.live.style.height = `${rows * this.ch}px`;
      this.host.style.height = `${Math.min(rows, this.term.rows) * this.ch}px`;
    }
    if (this.following) this.page.scrollTop = this.page.scrollHeight;
    else this.fresh = Math.max(0, this.printed() - this.freshFrom);
    this.place();
    this.suggest();
  }

  // --- the rest of an earlier command, in grey after the cursor ------------------------------------------

  private ghost = document.createElement("span");
  private hint = "";
  private ownHints = false; // zsh-autosuggestions is on in this shell
  private echoed = true; // the screen shows the last key, as far as can be told
  /** Where a command ran, as the suggestions are kept: "" is this Mac as its own user. */
  private placeOf(r: Rec) {
    const host = this.remote && r.host === this.name ? this.conn?.alias || r.host : r.host;
    return host || r.user ? `${r.user}@${host}` : "";
  }
  private suggest() {
    const r = this.recorder.cur, place = r ? this.placeOf(r) : "", on = settings.suggest && this.integrated && !(this.ownHints && !place) && this.phase === "live" && !this.command && r;
    const typed = on ? this.recorder.typed : undefined, hint = typed ? suggestion(place, typed, r!.cwd) : "";
    if (hint !== this.hint) this.ghost.textContent = this.hint = hint;
    if (!hint) return;
    const b = this.term.buffer.active;
    Object.assign(this.ghost.style, { left: `${b.cursorX * this.cw}px`, top: `${(b.baseY + b.cursorY - b.viewportY) * this.ch}px`, maxWidth: `${(this.term.cols - b.cursorX) * this.cw}px` });
  }
  /** → takes the suggestion and ⌥→ its next word. Until the last key shows, what is grey may be out of date. */
  private takesHint(e: KeyboardEvent): boolean {
    if (e.type !== "keydown" || !this.hint || !this.echoed || e.key !== "ArrowRight" || e.metaKey || e.ctrlKey || e.shiftKey || e.isComposing) return false;
    e.preventDefault();
    this.echoed = false;
    this.send(e.altKey ? word(this.hint) : this.hint);
    this.follow();
    return true;
  }

  private printed() { return this.recs.reduce((n, r) => n + r.lines + r.dropped, 0) + this.recorder.trimmed + (this.recorder.running ? this.recorder.used() : 0); }

  /** Shows the rows of the live terminal that belong at the page's scroll position. */
  private place() {
    const b = this.term.buffer.active;
    const line = this.following ? b.baseY : Math.min(b.baseY, Math.max(0, Math.round((this.page.scrollTop - this.live.offsetTop) / this.ch)));
    if (line !== b.viewportY) this.term.scrollToLine(line);
    const r = this.recorder.cur;
    const head = r && this.recorder.running && (!this.following || this.facts.length) ? this.views.get(r)!.el : undefined;
    this.above = head && head.offsetTop + head.offsetHeight < this.page.scrollTop ? r!.command : "";
  }

  follow(force = false) {
    if (this.following && !force) return;
    this.following = true;
    this.scrolledUp = false;
    this.fresh = 0;
    this.term.scrollToBottom();
    this.layout();
  }

  /** Puts a full-screen program over the part of the page in view: it would lie at the page's top, above that. */
  private cover() { this.host.style.top = this.full ? `${this.page.scrollTop}px` : ""; }

  private leave() {
    if (!this.following) return;
    this.following = false;
    this.scrolledUp = true;
    this.freshFrom = this.printed();
    this.fresh = 0;
  }

  private events() {
    const page = this.page;
    page.addEventListener("scroll", () => {
      this.cover();
      if (this.full || !this.visible) return;
      const gap = page.scrollHeight - page.clientHeight - page.scrollTop;
      if (gap < 4) this.follow();
      else if (this.userScroll > performance.now()) this.leave();
      this.place();
    }, { passive: true });
    // The wheel scrolls the page, unless the program on screen wants it.
    page.addEventListener("wheel", (e) => {
      if (this.full || this.term.modes.mouseTrackingMode !== "none" && this.host.contains(e.target as Node)) return;
      this.userScroll = performance.now() + 400;
      if (e.deltaY < 0 && page.scrollTop > 0) this.leave();
      e.stopPropagation();
    }, { capture: true, passive: true });
    // Keys pressed while a command has the focus go back to the shell, except those a button needs.
    page.addEventListener("keydown", (e) => {
      if (!this.focused || e.metaKey || (e.target as Element).closest(".panel")) return;
      const button = (e.target as Element).closest("button");
      if (e.key === "Escape") { e.preventDefault(); this.focus(); this.follow(); }
      else if (e.key === "Tab") { if (button === this.actions.lastElementChild && !e.shiftKey) { e.preventDefault(); this.focusRecord(this.focused); this.views.get(this.focused)!.el.focus(); } }
      else if (e.key.length === 1 && !(button && e.key === " ")) this.focus();
    });
    page.addEventListener("pointerdown", (e) => { this.userScroll = Infinity; if (!(e.target as Element).closest(".rec")) this.unfocus(); });
    page.addEventListener("pointerup", (e) => {
      this.userScroll = performance.now() + 400;
      if ((e.target as Element).closest("button, a, input, label, .panel")) return;
      const s = getSelection();
      if ((!s || s.isCollapsed) && (e.target as Element).closest("[data-keep]")) return; // a cell or value was picked
      if (!s || s.isCollapsed) { if (this.phase !== "ended") this.focus(); this.selection = { lines: 0, commands: 0 }; }
      else this.measureSelection();
    });
  }

  focus() { this.unfocus(); if ((this.talking || this.browsing) && this.toField) this.toField(); else this.term?.focus(); }

  setVisible(on: boolean) {
    if (on === this.visible || !this.term) return;
    this.visible = on;
    if (!on) {
      drawn = [...drawn.filter((s) => s !== this), this];
      for (const s of drawn.splice(0, Math.max(0, drawn.length - KEEP_DRAWN))) { s.gl?.dispose(); s.gl = undefined; }
      return;
    }
    this.unseen = "";
    drawn = drawn.filter((s) => s !== this);
    // xterm stops drawing while hidden and notices a frame late that it is back.
    (this.term as any)._core._renderService._handleIntersectionChange({ isIntersecting: true });
    if (this.gl && this.looked === drawing()) this.fit(); else this.look();
    for (const s of this.shown.values()) s.live?.restart();
    this.followLog();
    this.readOn();
    this.page.dispatchEvent(new Event("scroll")); // views draw what is now on screen
  }
  /** Gives it the keyboard, unless something in it was clicked and has it already. */
  setFront(on: boolean) {
    if (on === this.front) return;
    this.front = on;
    if (!on || !this.term) return;
    flushSync();
    if (!this.page.closest(".session")!.contains(document.activeElement)) this.focus();
  }
  get space() { return { w: this.page?.clientWidth ?? 0, h: this.page?.clientHeight ?? 0 }; }

  // --- commands as things to move between and act on ------------------------------------------------

  private makeActions() {
    const el = document.createElement("span");
    el.className = "acts";
    return el;
  }
  /** The actions for one command, and for the way it is shown. */
  private fillActions(r: Rec) {
    const el = this.actions, g = this.guesses.get(r), s = this.shown.get(r), what = `${r.id} ${s?.kind} ${g?.kind} ${r === this.recorder.cur}`;
    if (el.dataset.for === what) return; // replacing a button while it is pressed would lose the click
    el.dataset.for = what;
    el.replaceChildren();
    const add = (label: string, keys: string, run: (b: HTMLElement) => void) => {
      const b = document.createElement("button");
      b.textContent = keys ? `${label} ${keys}` : label;
      b.addEventListener("click", (e) => { e.stopPropagation(); run(b); });
      el.append(b);
      return b;
    };
    const open = (b: HTMLElement, kind: "views" | "more") => {
      const a = b.getBoundingClientRect();
      this.menu = this.menu ? undefined : { r, right: innerWidth - a.right, top: a.bottom + 6, above: a.top - 6, kind };
    };
    if (s) {
      add(`${names[s.kind]} ▾`, "", (b) => open(b, "views")).className = "now";
      add("Original", keysOf("view"), () => this.toggleView(r));
      if (s.kind !== "agent") add(s.kind === "table" || s.kind === "log" || s.kind === "terraform" || s.kind === "plan" ? "Filter" : "Search", "", () => s.part.search());
    } else if (g) add(names[g.kind], keysOf("view"), () => this.toggleView(r));
    if (r === this.recorder.cur) return; // still running
    if (this.explain && r.kind === "command" && r.exitCode) add("Explain", keysOf("explain"), () => this.explain!(r));
    add("Copy output", keysOf("copy-output"), () => this.copyOutput(r));
    const extra: [string, string, () => void][] = [
      ["Copy command", keysOf("copy-command"), () => this.copyCommand(r)],
      ["Run again", "", () => this.runAgain(r)],
    ];
    if (this.askAbout) extra.push(["Ask", "", () => this.askAbout!(r)]);
    if (extra.length) {
      const more = add("⋯", "", (b) => open(b, "more"));
      more.classList.add("dots");
      more.setAttribute("aria-label", "More actions");
      more.title = "More actions";
    }
  }
  private acting?: Rec;
  private aside = new Map<Rec, ViewKind>(); // views find has set aside
  private offerActions(r: Rec) {
    const v = this.views.get(r);
    if (!v || (!this.recs.includes(r) && !this.guesses.has(r))) return;
    this.acting = r;
    this.fillActions(r);
    if (!v.cap.contains(this.actions)) v.cap.append(this.actions);
  }

  private unfocus() {
    if (!this.focused) return;
    this.views.get(this.focused)?.el.classList.remove("focus");
    this.focused = undefined;
    this.page.classList.remove("browsing");
  }

  private focusRecord(r: Rec) {
    this.unfocus();
    this.focused = r;
    const el = this.views.get(r)!.el;
    el.classList.add("focus");
    this.page.classList.add("browsing");
    this.offerActions(r);
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
  }

  /** Moves to the previous (-1) or next (1) command; past the last one is the prompt. */
  move(step: number) {
    const at = this.focused ? this.recs.indexOf(this.focused) : this.recs.length;
    const to = Math.max(0, at + step);
    if (to >= this.recs.length) { this.focus(); this.follow(); return; }
    this.leave();
    this.focusRecord(this.recs[to]);
    this.views.get(this.recs[to])!.el.scrollIntoView({ block: "nearest" });
    this.place();
  }

  private get subject() { return this.focused ?? (this.actions.matches(":hover") ? this.acting : undefined) ?? this.recs.at(-1); }
  copyCommand(r = this.subject) { if (r) void copyText(r.command); }
  copyOutput(r = this.subject) { if (r) void copyText(r.pieces.map((p) => p.text).join("\n")); }
  runAgain(r = this.subject) {
    if (!r || r.kind !== "command" || this.recorder.running || this.phase !== "live") return;
    this.insert(r.command);
    this.send("\r");
  }
  /** Asks the assistant why a failed command failed, and for a fix to run. */
  explainFailed(r?: Rec) {
    const hit = r ?? (this.focused?.kind === "command" && this.focused.exitCode ? this.focused : [...this.recs].reverse().find((x) => x.kind === "command" && x.exitCode));
    if (!hit || !hit.exitCode) return this.say("No failed command to explain");
    if (!this.explain) return this.say("The assistant isn't available");
    this.explain(hit);
  }

  /** Puts a command at the prompt without running it. Pasted, so one of several lines stays in one piece. */
  insert(command: string) {
    if (this.recorder.running || this.phase !== "live") return;
    this.send(this.term.modes.bracketedPasteMode ? `\x1b[200~${command}\x1b[201~` : command.split("\n")[0]);
    this.focus();
    this.follow();
  }

  // --- actions on a row of a table -------------------------------------------------------------------

  pending: PendingAction | undefined = $state.raw();
  private actionAnswer?: (yes: boolean, command?: string) => void;

  /** Runs a row's action as if typed at the prompt, asking first wherever the approval rules do. */
  async runAction(a: ReadyAction) {
    if (this.occupied) { this.say(this.occupied); return; }
    if (/[\x00-\x08\x0b-\x1f\x7f]/.test(a.command)) { this.say("That command has control characters in it."); return; }
    let command = a.command;
    let p = await this.checkAction(command), line = p.line;
    if (!(p.reads && p.loose && !p.production)) {
      for (;;) {
        const asked = p;
        const reason = p.production ? "Production" : p.reads ? "Only reads, but asks here" : p.why;
        const yes = await this.askAction({ ...a, command, where: this.actionSpot(p), reason, strict: p.production || p.place === "unknown", warn: p.production });
        if (!yes.yes) { this.focus(); return; }
        if (yes.command && yes.command !== command) command = yes.command;
        const next = await this.checkAction(command);
        // The tab went elsewhere while the question was open: the answer was about another place.
        if (next.place === asked.place && next.doing === asked.doing && next.production === asked.production) break;
        p = next;
      }
      line = command; // what the user approved, as shown
    }
    if (this.occupied) { this.focus(); this.say(this.occupied); return; }
    if (/\n/.test(line) && !this.term.modes.bracketedPasteMode) { this.focus(); this.say("This shell takes one line at a time."); return; }
    this.put(line);
    this.focus();
  }
  private checkAction(command: string): Promise<Place> {
    return ask<Place>("assist-check", { tab: this.tab, remote: this.remote || !!this.away || !!this.dialled, conn: this.conn?.id ?? "", command });
  }
  private actionSpot(p: Place) {
    if (p.place === "mac") return `This Mac · ${this.cwd}`;
    if (p.place === "remote") return `${this.dialled || this.where || base(this.cwd)} · ${this.cwd}`;
    return `Unknown shell${p.doing ? ` · started by ${p.doing}` : ""}`;
  }
  private askAction(a: PendingAction): Promise<{ yes: boolean; command?: string }> {
    this.actionAnswer?.(false); // one question at a time: the newer one takes its place
    return new Promise((res) => {
      this.actionAnswer = (yes, command) => { this.actionAnswer = undefined; this.pending = undefined; this.layoutSoon(); res({ yes, command }); };
      this.pending = a;
      this.follow();
      this.layoutSoon();
    });
  }
  answerAction(yes: boolean, command?: string) { this.actionAnswer?.(yes, command); }

  /** The selected commands and output, whether or not they are drawn at the moment. */
  selected(prompts = false): string {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return "";
    const range = sel.getRangeAt(0), parts: string[] = [];
    if (!this.records.contains(range.startContainer) && !this.records.contains(range.endContainer) && !range.intersectsNode(this.records)) return "";
    for (const el of this.records.querySelectorAll<HTMLElement>(".cmd, .chunk, .view")) {
      if (!range.intersectsNode(el)) continue;
      if (el.className === "view") { const t = this.selectedIn(el, range); if (t) parts.push(t); continue; }
      if (el.className === "chunk" && el.parentElement!.classList.contains("viewing")) continue; // its view answers
      const r = document.createRange();
      r.selectNodeContents(el);
      if (range.compareBoundaryPoints(Range.START_TO_START, r) > 0) r.setStart(range.startContainer, range.startOffset);
      if (range.compareBoundaryPoints(Range.END_TO_END, r) < 0) r.setEnd(range.endContainer, range.endOffset);
      // A block that isn't drawn can't hold an end of the selection, so all of it is selected.
      const whole = this.blocks.get(el)?.text ?? el.textContent!, text = el.firstChild ? r.toString() : whole;
      if (text || !whole) parts.push(prompts && el.className === "cmd" && text === whole ? `$ ${text}` : text);
    }
    return parts.join("\n");
  }

  /** Inside one row of a view, the text selected. Over several rows, whole rows: as printed, or for JSON as shown. */
  private selectedIn(el: HTMLElement, range: Range): string {
    const part = [...this.shown.values()].find((s) => s.el === el)?.part;
    if (!part) return "";
    const rows = [...el.querySelectorAll<HTMLElement>("[data-i]")].filter((r) => range.intersectsNode(r)).map((r) => +r.dataset.i!);
    const starts = el.contains(range.startContainer), stops = el.contains(range.endContainer);
    if (starts && stops && rows[0] === rows.at(-1)) return range.toString();
    return rows.length ? part.lines(starts ? rows[0] : 0, stops ? rows.at(-1)! : part.size() - 1) : range.toString();
  }

  private measureSelection() {
    const sel = getSelection()!, range = sel.rangeCount ? sel.getRangeAt(0) : undefined;
    const commands = range ? [...this.records.querySelectorAll(".cmd")].filter((c) => range.intersectsNode(c.parentElement!)).length : 0;
    this.selection = commands > 1 ? { commands, lines: this.selected().split("\n").length } : { lines: 0, commands: 0 };
  }

  // --- find ------------------------------------------------------------------------------------

  liveText(rows: number) {
    const b = this.term.buffer.normal, end = this.recorder.used();
    return Array.from({ length: Math.min(rows, end) }, (_, i) => b.getLine(end - 1 - i)?.translateToString(true) ?? "").reverse().join("\n");
  }

  find(q: Query) {
    if (this.finder) return this.finder.find(q);
    const re = pattern(q), b = this.term.buffer.normal;
    const live = re && this.phase !== "ended" ? Array.from({ length: this.recorder.used() }, (_, y) => b.getLine(y)?.translateToString(true) ?? "") : [];
    this.matches = re ? search(this.recs, live, re) : [];
    this.match = this.matches.length - 1; // the newest, nearest the prompt
    this.goTo();
  }

  step(by: number) {
    if (this.finder) return this.finder.step(by);
    if (!this.matches.length) return;
    this.match = (this.match + by + this.matches.length) % this.matches.length;
    this.goTo();
  }

  private goTo() {
    this.term.clearSelection();
    const m = this.matches[this.match];
    if (m?.rec) {
      if (m.piece >= 0 && this.shown.has(m.rec)) { this.aside.set(m.rec, this.shown.get(m.rec)!.kind); this.original(m.rec); } // find searches what was printed
      const v = this.views.get(m.rec);
      const el = m.piece < 0 ? v?.el.querySelector<HTMLElement>(".cmd") : v?.chunks[m.piece];
      if (el) {
        if (m.piece >= 0) this.show(el, true);
        this.leave();
        const box = rangeIn(el, m.start, m.end)?.getBoundingClientRect(), p = this.page.getBoundingClientRect();
        if (box && (box.top < p.top + 80 || box.bottom > p.bottom - 40)) this.page.scrollTop += box.top - p.top - p.height / 2;
        this.place();
      }
    } else if (m) {
      const cur = this.recorder.cur;
      if (cur && this.shown.has(cur)) { this.aside.set(cur, "log"); this.original(cur); }
      const y = this.live.offsetTop + m.piece * this.ch;
      if (y < this.page.scrollTop || y > this.page.scrollTop + this.page.clientHeight - this.ch) { this.leave(); this.page.scrollTop = y - this.page.clientHeight / 2; this.place(); }
      this.term.select(m.start, m.piece, m.end - m.start);
    }
    this.paintMatches();
  }

  endFind() {
    this.finder?.end();
    this.matches = []; this.match = -1;
    this.term.clearSelection();
    this.paintMatches();
    for (const [r, kind] of this.aside) this.view(r, kind);
    this.aside.clear();
    this.focus();
  }

  private paintMatches() {
    if (!("highlights" in CSS)) return;
    const all: Range[] = [], now: Range[] = [];
    this.matches.forEach((m, i) => {
      const v = m.rec && this.views.get(m.rec), el = m.piece < 0 ? v?.el.querySelector<HTMLElement>(".cmd") : v?.chunks[m.piece];
      const r = el?.firstChild ? rangeIn(el, m.start, m.end) : undefined;
      if (r) (i === this.match ? now : all).push(r);
    });
    CSS.highlights.set("found", new Highlight(...all));
    CSS.highlights.set("found-now", new Highlight(...now));
  }

  themed() { void isLight(); this.look(); }
}
