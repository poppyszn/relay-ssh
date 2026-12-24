// The window: its tabs, what each is called, and every action a menu item or shortcut can name.
import { Chat } from "./assist/assist.svelte";
import type { Event as Assisted } from "./assist/chat";
import { agentOf, agents } from "./agent/agents";
import type { Entry as Ran } from "./agent/ledger";
import { ledger, type Run } from "./agent/ledger.svelte";
import type { Heard } from "./agent/talk";
import { ask } from "./control";
import { usual } from "./shortcuts.svelte";
import { accelerator } from "./keys";
import { blank } from "./connections";
import { portable } from "./portable";
import { day, type Chosen } from "./backup";
import { base, duration, elapsed } from "./format";
import type { Rec } from "./session/recorder";
import { tabsFrom } from "./session/past";
import { Session, type Connection, type Target } from "./session/session.svelte";
import { change, go, helpers, save, settings, zoom, type Helper } from "./settings.svelte";
import { chime } from "./sound";
import { blankEntry, type Entry } from "./vault";
import { vault } from "./vault.svelte";

export interface Notice { id: number; tab: number; rec?: Rec; title: string; where: string; command: string; detail: string; bad: boolean }

class App {
  tabs: Session[] = $state.raw([]);
  notices: Notice[] = $state.raw([]);
  private noticeId = 0;
  private noticeTimers = new Map<number, ReturnType<typeof setTimeout>>();
  active = $state(0); // a session's id
  overlay: "" | "open" | "palette" | "shortcuts" | "missions" = $state("");
  mission: "now" | "record" = $state("now"); // the page of Mission control
  finding = $state(false);
  closing: Session | undefined = $state.raw();
  quitting = $state(false);
  connections: Connection[] = $state.raw([]);
  sidebar = $state(false);
  side: "assistant" | "connections" | "vault" = $state("connections");
  called = $state(0); // how often a part of the sidebar was asked for, even one already showing: it takes the keyboard
  editing: Connection | undefined = $state.raw(); // in the sidebar's form; without an id it is new
  deleting: Connection | undefined = $state.raw();
  importing = $state(false);
  settings = $state(""); // the page of the settings that is open
  recording: ((id: string) => void) | undefined; // a new shortcut is being pressed; a menu item's own arrives as its action
  backing = $state(false);
  restoring: Chosen | undefined = $state.raw(); // the file that was chosen
  checking: Connection | undefined = $state.raw(); // a restored command, before it runs the first time
  missing: string[] = $state.raw([]); // programs a saved connection needs that aren't installed
  sideChat: Chat | undefined = $state.raw(); // one conversation across all tabs; the tab in front is its default context
  private checked = new Map<string, Promise<void>>();
  problem = $state(""); // why the connections couldn't be read

  /** The tabs at the top. A tunnel is one only while it is in front. */
  get strip() { return this.tabs.filter((t) => !t.tunnel || t.id === this.active); }
  get current() { return this.tabs.find((t) => t.id === this.active); }

  /** Opens the tabs of last time: those whose programs still run as they are now, and the rest at the same place. */
  async back() {
    const got = await ask<{ tabs: { id: string; tab: unknown }[]; layout: unknown }>("kept").catch(() => ({ tabs: [], layout: null }));
    const { tabs, active } = tabsFrom(got.tabs, settings.tabsBack ? got.layout : null), open: Session[] = [];
    if (tabs.length) await this.load();
    tabs.forEach((t, i) => {
      const conn = t.conn ? this.connections.find((c) => c.id === t.conn) : undefined, tunnel = conn?.protocol === "tunnel", behind = i !== active || tunnel;
      if (tunnel && !t.live) return; // it was turned off by quitting
      const target: Target | undefined = t.kind === "host" && t.host ? { kind: "host", host: t.host } : (t.kind === "saved" || t.kind === "signin") && conn ? { kind: t.kind, conn } : t.kind === "local" || t.live ? { kind: "local" } : undefined;
      if (target) open.push(this.add(target, t.live ? { attach: t.id, behind } : { cwd: target.kind === "local" ? t.cwd : undefined, rest: target.kind !== "local", behind }));
    });
    this.tabs = open;
    const seen = open.filter((s) => !s.tunnel);
    if (!seen.length) this.open(); else this.select(seen.find((s) => !s.opening) ?? seen[0]);
    this.settled = true;
  }
  settled = $state(false); // the tabs of last time are open, so what is open now may be written down
  /** What is open, for the next time. No command and no output is in it. */
  get layout() { return { tabs: this.tabs.map((s) => ({ ...s.tabbed, id: s.kept || undefined, cwd: s.remote || s.away ? undefined : s.cwd })), active: this.tabs.findIndex((s) => s.id === this.active) }; }
  private writing = 0;
  write(layout: App["layout"]) { clearTimeout(this.writing); this.writing = window.setTimeout(() => void ask("layout-keep", layout).catch(() => {}), 300); }

  open(target: Target = { kind: "local" }) {
    const from = this.current, here = target.kind === "local" && from && !from.remote && !from.away && !from.dialled ? from.cwd : undefined;
    const s = this.add(target, { cwd: here });
    const at = this.tabs.findIndex((t) => t.id === this.active);
    this.tabs = [...this.tabs.slice(0, at + 1), s, ...this.tabs.slice(at + 1)];
    this.select(s);
    return s;
  }

  private add(target: Target, start: ConstructorParameters<typeof Session>[1]) {
    const s = new Session(target, start);
    s.onUp = () => { if (this.active === s.id && this.before && this.tabs.includes(this.before)) this.select(this.before); this.before = undefined; };
    s.needVault = () => this.do("vault");
    s.saved = () => void vault.load();
    s.askAbout = (r) => { const c = this.chat(s); c.about = r; c.aboutTab = s; this.do("assistant"); };
    s.explain = (r) => this.explain(s, r);
    s.clearExplain = () => { if (this.sideChat?.explainTab === s) { this.sideChat.explainFor = undefined; this.sideChat.explainTab = undefined; } };
    s.evictChat = () => { if (this.sideChat?.askTab === s || this.sideChat?.runningTab === s) { /* keep the chat; a closed tab ends what was there */ this.sideChat?.tabClosed(s); } };
    s.notify = (r) => this.notify(s, r);
    s.notifyAgent = (title, command, detail, bad = false) => this.notifyAgent(s, title, command, detail, bad);
    return s;
  }

  /** Opens a saved connection. A command from a backup is shown first, and Go refuses to run it until then. */
  async connect(c: Connection): Promise<Session | undefined> {
    if (c.restored) { this.checking = c; return; }
    if (c.protocol === "tunnel") { await this.turnOn(c); return; }
    const t = c.protocol === "postgres" ? this.connections.find((x) => x.id === c.jump) : undefined;
    if (t && this.tunnel(t)?.phase !== "live") {
      this.current?.say(`Turning on ${t.name} first`);
      if (!await this.turnOn(t)) { this.select(this.tunnel(t)); return; } // what went wrong is there to read
    }
    return this.open({ kind: "saved", conn: c });
  }

  // --- tunnels: sessions out of sight, with a switch each ---------------------------------------------
  tunnel(c: Connection) { return this.tabs.find((t) => t.tunnel && t.conn!.id === c.id); }
  /** Gives whether it came up. */
  turnOn(c: Connection): Promise<boolean> {
    if (c.restored) { this.checking = c; return Promise.resolve(false); }
    let s = this.tunnel(c);
    if (!s) { s = this.add({ kind: "saved", conn: c }, { behind: true }); this.tabs = [...this.tabs, s]; }
    else if (s.phase === "ended") { s.target = { kind: "saved", conn: c }; s.retry(); }
    return s.up();
  }
  switch(c: Connection) { const s = this.tunnel(c); if (s && tunnelState(s).on) this.close(s, true); else void this.turnOn(c); }
  private before: Session | undefined; // was in front of a tunnel that had something to ask
  forward(s: Session) { if (s.id !== this.active) { this.before = this.current; this.select(s); } }
  async trust(c: Connection) {
    this.checking = undefined;
    try { await ask("trust", { id: c.id, command: c.command }); await this.load(); void this.connect({ ...c, restored: "" }); }
    catch (e) { this.current?.say((e as Error).message); void this.load(); }
  }

  async restore() {
    if (this.asked) return;
    try { this.restoring = (await ask<Chosen | null>("restore-choose", {})) ?? undefined; }
    catch (e) { this.current?.say(`That file can't be opened: ${(e as Error).message}`); }
  }

  select(s: Session | undefined) {
    if (!s) return;
    if (this.finding) this.stopFinding();
    this.active = s.id;
    s.unseen = "";
    this.clearNotices(s.id);
  }

  /** Shows a quiet card when a command finishes or fails in a tab that isn't in front. */
  notify(s: Session, r: Rec) {
    if (!settings.notify) return;
    const bad = !!r.exitCode;
    const id = ++this.noticeId;
    const n: Notice = {
      id, tab: s.id, rec: r, bad,
      title: bad ? "Command failed" : "Command finished",
      where: label(s, false).name,
      command: r.command.trim() || "command",
      detail: [duration(r.duration), r.exitCode ? `exit ${r.exitCode}` : ""].filter(Boolean).join(" · "),
    };
    this.announce(n);
  }
  /** The same for a background agent that finishes or needs an answer. */
  notifyAgent(s: Session, title: string, command: string, detail: string, bad = false) {
    if (!settings.notify) return;
    const id = ++this.noticeId;
    const n: Notice = { id, tab: s.id, title, where: label(s, false).name, command, detail, bad };
    this.announce(n);
  }
  lately: (Notice & { at: number })[] = $state.raw([]); // the newest first, for Mission control
  private announce(n: Notice) {
    this.lately = [{ ...n, at: Date.now() }, ...this.lately].slice(0, 30);
    const card = () => {
      this.notices = [n, ...this.notices].slice(0, 4);
      this.noticeTimers.set(n.id, setTimeout(() => this.dismissNotice(n.id), n.bad ? 12_000 : 9000));
      if (settings.notifySound) chime(n.bad);
    };
    if (document.hasFocus() && !document.hidden) return card();
    // In another app a card here wouldn't be seen.
    ask("notify", { title: n.title, where: n.where, body: [n.command.split("\n")[0].slice(0, 200), n.detail].filter(Boolean).join(" · "), tab: String(n.tab), sound: settings.notifySound }).catch(card);
  }
  dismissNotice(id: number) {
    clearTimeout(this.noticeTimers.get(id));
    this.noticeTimers.delete(id);
    this.notices = this.notices.filter((n) => n.id !== id);
  }
  private clearNotices(tab: number) {
    for (const n of this.notices) if (n.tab === tab) this.dismissNotice(n.id);
  }
  openNotice(n: Notice) {
    const s = this.tabs.find((t) => t.id === n.tab);
    this.dismissNotice(n.id);
    if (!s) return;
    this.select(s);
    // Let the tab switch settle before scrolling and picking the block out.
    requestAnimationFrame(() => {
      if (this.active !== s.id || !this.tabs.includes(s)) return;
      if (n.rec && s.recs.includes(n.rec)) s.reveal(n.rec);
      else s.focus();
    });
  }

  /** Whether what an agent did can still be gone to. */
  canShow(r: Run, e: Ran) { const b = ledger.block(e); return b ? this.tabs.some((t) => t.recs.includes(b) || t.recorder?.cur === b) : !!r.tab && this.tabs.some((t) => t.id === r.tab); }
  showEntry(r: Run, e: Ran) {
    const b = ledger.block(e), s = this.tabs.find((t) => (b ? t.recs.includes(b) || t.recorder?.cur === b : t.id === r.tab));
    this.dismiss();
    if (!s) return;
    this.select(s);
    requestAnimationFrame(() => { if (this.active !== s.id) return; if (b) s.reveal(b); else s.revealTool(e.key); });
  }

  close(s = this.current, sure = false) {
    if (!s) return;
    if (!sure && s.running && s.phase === "live" && !(s.remote && !s.integrated && !s.full)) { this.closing = s; return; }
    this.closing = undefined;
    const others = this.strip.filter((t) => t !== s && !t.tunnel), at = this.strip.indexOf(s);
    if (!s.tunnel && !others.length && this.tabs.length > 1) return this.quit(); // tunnels are still on
    this.clearNotices(s.id);
    s.dispose();
    this.tabs = this.tabs.filter((t) => t !== s);
    if (!this.tabs.length) void ask("quit");
    else if (s.id === this.active) this.select(this.before && others.includes(this.before) ? this.before : others[Math.min(at, others.length - 1)]);
  }

  /** Tabs with something to lose. A remote shell counts as a session, its login is not "running". */
  get busy() { return this.tabs.filter((t) => t.phase === "live" && t.running && !(t.remote && t.command === t.heading) && !t.dialled); }
  get remote() { return this.tabs.filter((t) => t.phase === "live" && (t.remote || t.away || t.dialled)); }

  quit(sure = false) {
    void ask("quitting"); // tells Go the page is alive and deciding
    if (sure || this.quitting || (!this.busy.length && !this.remote.length)) void ask("quit");
    else { this.overlay = ""; this.closing = undefined; this.quitting = true; }
  }

  /** Whether quitting can leave everything running. */
  get canStay() { return [...this.busy, ...this.remote].some((s) => s.kept); }
  stay() { void ask("quit", { keep: true }); }

  async load() {
    try { this.connections = (await ask<Connection[] | null>("connections")) ?? []; this.problem = ""; }
    catch (e) { this.problem = (e as Error).message; }
  }

  /** Asks once for each program. The answer takes as long as opening a shell, so nothing waits for it. */
  async checkTools(programs: string[], again = false) {
    const all = [...new Set(programs)], unknown = all.filter((p) => again || !this.checked.has(p));
    if (unknown.length) {
      const answer = ask<string[]>("missing", unknown).catch(() => []).then((gone) => { this.missing = [...this.missing.filter((p) => !unknown.includes(p)), ...gone]; });
      for (const p of unknown) this.checked.set(p, answer);
    }
    await Promise.all(all.map((p) => this.checked.get(p)));
  }

  constructor() { go.hear = () => this.tellGo(); go.keep = () => { clearTimeout(this.keeping); this.keeping = window.setTimeout(() => void ask("settings-keep", portable()).catch(() => {}), 300); }; vault.changed = () => { for (const t of this.tabs) t.vaultChanged(); }; }

  /** Asks the connected agent why a command failed, with the cause and a fix ready to run. */
  explain(s: Session, r: Rec) {
    this.do("assistant");
    const c = this.chat(s);
    if (!settings.connected[c.agent]) { s.say("Connect an assistant in the sidebar to explain a failure"); return; }
    void c.explain(r, s);
  }

  /** Offers a secret to the next command of the tab in front. */
  async give(e: Entry) {
    const s = this.current;
    if (!s) return;
    if (s.remote || s.away || s.dialled || s.running || s.phase !== "live") return s.say("Go to a prompt on this Mac first");
    try { s.gift = await ask<{ name: string; programs: string[] }>("give", { tab: s.tab, id: e.id }); s.notice = ""; s.focus(); void vault.load(); }
    catch (err) { s.say((err as Error).message); }
  }
  /** What Claude Code reports, for the tab it runs in. */
  hear(h: Heard) {
    const s = this.tabs.find((t) => t.tab === h.tab);
    if (s) s.hear(h); else if (h.id) void ask("agent", { tab: h.tab, id: h.id }).catch(() => {});
  }
  /** The assistant's conversation about a tab, which begins when it is first looked at. */
  /** Back to before the assistant was connected: what it was doing ends, and its conversations go. */
  disconnect(agent: Helper) {
    change("connected", { ...settings.connected, [agent]: false });
    const other = helpers.find((h) => settings.connected[h]);
    if (this.sideChat?.agent === agent) { if (other) this.sideChat.use(other); else { this.sideChat.close(); this.sideChat = undefined; } }
    if (other && settings.agent === agent) change("agent", other);
  }
  /** The user says yes to an agent, or goes back to one. The conversation on screen becomes one with it. */
  enlist(agent: Helper) { change("connected", { ...settings.connected, [agent]: true }); change("agent", agent); this.sideChat?.use(agent); }
  chat(s: Session = this.current!) { return (this.sideChat ??= new Chat(s)); }
  assisted(e: Assisted) {
    const c = this.sideChat;
    if (c?.id === e.chat) c.hear(e); else if (e.call) void ask("assist-stop", e.chat);
  }
  given(tab: string) { for (const t of this.tabs) if (t.tab === tab) t.gift = undefined; }
  takeBack(s: Session) { s.gift = undefined; void ask("give-back", { tab: s.tab }); s.focus(); }

  async removeEntry(e: Entry) {
    try { await vault.run("vault-delete", { id: e.id }); if (vault.editing?.id === e.id) vault.editing = undefined; }
    catch (err) { this.current?.say(`${e.name} wasn't deleted: ${(err as Error).message}`); }
    vault.deleting = undefined;
  }
  async resetVault(text: string) {
    try { await vault.run("vault-reset", { text }); } catch (err) { this.current?.say((err as Error).message); }
    vault.resetting = false;
  }

  edit(c: Connection = blank()) { this.overlay = ""; this.sidebar = true; this.side = "connections"; this.editing = c; }

  async remove(c: Connection) {
    try { await ask("remove", c.id); if (this.editing?.id === c.id) this.editing = undefined; }
    catch (e) { this.current?.say(`${c.name} wasn't deleted: ${(e as Error).message}`); }
    await this.load();
    this.deleting = undefined;
  }

  /** Something in front is waiting for an answer, so keys aren't for the session. */
  get covered() { return !!this.settings || this.asked || this.finding; }
  /** A dialog or list is open, also above the settings. */
  get asked() { return !!(this.overlay || this.current?.pasted || this.closing || this.quitting || this.deleting || this.importing || this.backing || this.restoring || this.checking || vault.deleting || vault.resetting); }

  show(o: typeof this.overlay) {
    if (o === "open") void this.load();
    this.overlay = this.overlay === o ? "" : o;
    if (!this.overlay) this.current?.focus();
  }
  dismiss() {
    if (this.settings && !this.asked) { this.settings = ""; this.current?.focus(); return; }
    const side = !!(this.deleting || this.checking || vault.deleting || vault.resetting); vault.deleting = undefined; vault.resetting = false; this.overlay = ""; this.closing = this.deleting = undefined; this.quitting = this.importing = this.backing = false; this.checking = undefined; if (this.restoring) { this.restoring = undefined; void ask("restore-close", {}); }
    if (this.current) this.current.pasted = "";
    if (!side && !this.settings) this.current?.focus();
  }
  stopFinding() { this.finding = false; this.current?.endFind(); }

  private keeping = 0;
  /** Sends Go the settings it acts on. */
  tellGo() {
    const keys = Object.fromEntries(Object.keys(settings.keys).filter((id) => id in usual).map((id) => [id, settings.keys[id] && accelerator(settings.keys[id])]));
    void ask("prefs", { lock: settings.lockAfter, stayOpen: settings.stayOpen, keys });
    go.keep();
  }

  do(id: string) {
    if (this.recording) return this.recording(id);
    // Anything that shows something in the window leaves the settings; what opens above them doesn't.
    if (this.settings && !/^(settings|about|zoom-|theme-|quit|backup|restore|vault-lock|palette|shortcuts|views|offer-|keep-prompt|import)/.test(id)) { this.settings = ""; if (id === "close-tab") return this.current?.focus(); }
    const s = this.current, tabs = this.strip, n = tabs.length;
    const go = (i: number) => this.select(tabs[(i + n) % n]);
    const at = tabs.findIndex((t) => t.id === this.active);
    const tab = /^tab-(\d)$/.exec(id);
    if (tab) return this.select(tab[1] === "9" ? tabs.at(-1) : tabs[+tab[1] - 1]);
    const leave = () => (document.activeElement as HTMLElement | null)?.blur(); // the sidebar takes the keyboard
    switch (id) {
      case "new-tab": this.overlay = ""; this.open(); break;
      case "close-tab": if (this.closing) this.close(this.closing, true); else this.close(); break;
      case "next-tab": go(at + 1); break;
      case "prev-tab": go(at - 1); break;
      case "quick-open": this.show("open"); break;
      case "sidebar": this.sidebar = !this.sidebar; if (this.sidebar) { leave(); void this.load(); void vault.load(); } else s?.focus(); break;
      case "assistant": leave(); this.overlay = ""; this.sidebar = true; this.side = "assistant"; this.called++; break;
      case "assist-stop": this.sideChat?.stop(); break;
      case "assist-over": this.sideChat?.takeOver(); break;
      case "connections": this.editing = undefined; this.sidebar = true; this.side = "connections"; this.called++; void this.load(); break;
      case "vault": leave(); this.overlay = ""; vault.editing = undefined; this.sidebar = true; this.side = "vault"; this.called++; void vault.load(); break;
      case "vault-lock": void vault.run("vault-lock"); break;
      case "new-entry": if (!vault.editing) { this.overlay = ""; this.sidebar = true; this.side = "vault"; vault.editing = blankEntry(); void vault.load(); } break;
      case "fill": this.overlay = ""; s?.choosePassword(); break;
      case "offer-fill": settings.offerFill = !settings.offerFill; save(); break;
      case "offer-save": settings.offerSave = !settings.offerSave; save(); break;
      case "offer-save-reset": settings.neverSave = {}; save(); break;
      case "new-connection": if (this.sidebar && this.side === "vault" && vault.state.unlocked) this.do("new-entry"); else if (!this.editing) this.edit(); break;
      case "import": this.overlay = ""; this.importing = true; break;
      case "backup": if (!this.asked || this.overlay) { this.overlay = ""; this.backing = true; } break;
      case "restore": this.overlay = ""; void this.restore(); break;
      case "palette": this.show("palette"); break;
      case "shortcuts": this.show("shortcuts"); break;
      case "find": this.finding = true; break;
      case "find-next": s?.step(1); break;
      case "find-prev": s?.step(-1); break;
      case "zoom-in": zoom(1); break;
      case "zoom-out": zoom(-1); break;
      case "zoom-reset": zoom(0); break;
      case "prev-command": s?.move(-1); break;
      case "next-command": if (s?.card?.open && !s.card.locked) s.card = { ...s.card, choosing: true, at: performance.now() }; else s?.move(1); break;
      case "latest": s?.focus(); s?.follow(); break;
      case "copy-command": s?.copyCommand(); break;
      case "copy-output": s?.copyOutput(); break;
      case "run-again": s?.runAgain(); break;
      case "explain": s?.explainFailed(); break;
      case "missions": this.mission = "now"; this.show("missions"); break;
      case "record": this.mission = "record"; this.overlay = ""; this.show("missions"); break;
      case "view": s?.toggleView(); break;
      case "settings": this.overlay = ""; if (!this.settings) { (document.activeElement as HTMLElement | null)?.blur(); this.settings = "Appearance"; } break;
      case "about": this.overlay = ""; this.settings = "About"; break;
      case "views": settings.views = settings.views === "never" ? "auto" : "never"; save(); break;
      case "views-reset": settings.original = {}; save(); break;
      case "clear": s?.clear(); s?.follow(); break;
      case "blocks-on": if (s?.plain) void s.turnOnBlocks(false); break;
      case "theme-system": case "theme-dark": case "theme-light": settings.theme = id.slice(6) as never; save(); break;
      case "keep-prompt": settings.keepPrompt = !settings.keepPrompt; save(); break;
      case "quit": this.quit(); break;
    }
  }
}
export const app = new App();

/** The agent that is running in a tab, or undefined. */
export const agentIn = (s: Session) => (s.talk ? s.talk.agent : s.running && s.phase === "live" ? agentOf(s.command) : undefined);

/** A tunnel's switch, and what it says beside it. */
export function tunnelState(s: Session | undefined): { on: boolean; word: string; bad: boolean } {
  if (!s) return { on: false, word: "Off", bad: false };
  if (s.phase !== "ended") return s.phase === "live" ? { on: true, word: "On", bad: false } : { on: true, word: s.asks ? "Needs you" : "Starting", bad: false };
  const e = s.ending;
  return e?.why === "dropped" && e.left ? { on: true, word: "Reconnecting", bad: false } : { on: false, word: e?.why === "failed" ? "Didn't start" : "Off · it closed", bad: true };
}

/** A tab's name and what it is doing, in words. */
export function label(s: Session, active: boolean): { name: string; state: string; bad: boolean } {
  const out = (state: string, bad = false) => ({ name: s.user ? `${s.user}${s.where ? `@${s.where}` : ` · ${base(s.cwd)}`}` : s.where || s.dialled || base(s.cwd), state, bad });
  if (s.phase === "connecting") return out("connecting");
  if (s.phase === "ended") {
    const e = s.ending;
    if (e?.why === "rest") return out("not connected");
    return e?.why === "dropped" ? out(e.left ? "reconnecting" : "disconnected", !e.left) : e?.why === "failed" ? out(s.remote ? "not connected" : "didn't start", true) : out(s.remote ? "closed" : "exited");
  }
  if (s.tunnel) return out("on");
  if (app.sideChat?.ask && app.sideChat.askTab === s) return out("needs your OK");
  if (s.talk) {
    const waits = s.talk.asks.length > 0 || !!s.talk.elsewhere;
    return waits ? { name: agents[s.talk.agent].runs, state: "waiting", bad: false } : { name: `${agents[s.talk.agent].runs} · ${base(s.cwd)}`, state: s.unseen && !active ? (s.unseen === "done" ? "done ✓" : "failed") : active || s.talk.state !== "working" ? "" : "working", bad: s.unseen === "failed" && !active };
  }
  if (s.full && !s.where && !s.dialled) return { name: `${s.command.trim().split(/\s+/)[0]} · ${base(s.cwd)}`, state: "", bad: false };
  if (s.running && !(s.remote && s.command === s.heading) && !s.dialled) {
    const ms = s.now - s.since;
    return out(ms < 2000 ? "" : active || ms < 60_000 ? "running" : `running ${elapsed(ms).split(" ")[0]}`);
  }
  if (s.unseen && !active) return out(s.unseen === "done" ? "done ✓" : "failed", s.unseen === "failed");
  return out("");
}

/** One list for the palette, the shortcut sheet and, in Go, the menu. */
export const actions: { id: string; title: string; group: string; note?: () => string }[] = [
  { group: "Tabs", id: "new-tab", title: "New tab" },
  { group: "Tabs", id: "close-tab", title: "Close tab" },
  { group: "Tabs", id: "next-tab", title: "Next tab" },
  { group: "Tabs", id: "prev-tab", title: "Previous tab" },
  { group: "Session", id: "find", title: "Find in session" },
  { group: "Session", id: "prev-command", title: "Previous command" },
  { group: "Session", id: "next-command", title: "Next command" },
  { group: "Session", id: "latest", title: "Jump to latest output" },
  { group: "Session", id: "view", title: "Switch between view and original" },
  { group: "Session", id: "copy-command", title: "Copy command" },
  { group: "Session", id: "copy-output", title: "Copy output" },
  { group: "Session", id: "run-again", title: "Run the last command again" },
  { group: "Session", id: "explain", title: "Explain why the last command failed" },
  { group: "Session", id: "clear", title: "Clear session" },
  { group: "Session", id: "fill", title: "Choose a password from the vault" },
  { group: "Session", id: "blocks-on", title: "Turn on blocks for this session" },
  { group: "Window", id: "quick-open", title: "Quick open" },
  { group: "Window", id: "sidebar", title: "Show or hide the sidebar" },
  { group: "Window", id: "assistant", title: "Ask the assistant" },
  { group: "Window", id: "assist-stop", title: "Stop the assistant" },
  { group: "Window", id: "assist-over", title: "Take over from the assistant" },
  { group: "Window", id: "connections", title: "Connections" },
  { group: "Window", id: "vault", title: "Vault" },
  { group: "Window", id: "missions", title: "Mission control" },
  { group: "Window", id: "record", title: "What agents ran" },
  { group: "Window", id: "new-connection", title: "New connection, or vault entry" },
  { group: "Window", id: "import", title: "Import from ~/.ssh/config" },
  { group: "Window", id: "backup", title: "Back up connections, keys and vault", note: () => (settings.lastBackup ? `last ${day(settings.lastBackup)}` : "") },
  { group: "Window", id: "restore", title: "Restore from a backup" },
  { group: "Window", id: "settings", title: "Settings" },
  { group: "Window", id: "palette", title: "Command palette" },
  { group: "Window", id: "shortcuts", title: "Keyboard shortcuts" },
  { group: "Window", id: "zoom-in", title: "Larger text" },
  { group: "Window", id: "zoom-out", title: "Smaller text" },
  { group: "Window", id: "zoom-reset", title: "Normal text size" },
  { group: "Window", id: "vault-lock", title: "Lock the vault" },
  { group: "Window", id: "new-entry", title: "New vault entry" },
  { group: "Settings", id: "offer-fill", title: "Offer vault entries at password prompts", note: () => (settings.offerFill ? "on" : "off") },
  { group: "Settings", id: "offer-save", title: "Offer to save passwords that worked", note: () => (settings.offerSave ? "on" : "off") },
  { group: "Settings", id: "offer-save-reset", title: "Forget where never to offer saving", note: () => Object.keys(settings.neverSave).join(", ") },
  { group: "Settings", id: "theme-system", title: "Theme: follow the system", note: () => (settings.theme === "system" ? "in use" : "") },
  { group: "Settings", id: "theme-dark", title: "Theme: dark", note: () => (settings.theme === "dark" ? "in use" : "") },
  { group: "Settings", id: "theme-light", title: "Theme: light", note: () => (settings.theme === "light" ? "in use" : "") },
  { group: "Settings", id: "views", title: "Show tables, logs and JSON in their own shape", note: () => ({ auto: "on", offer: "only offered", never: "off" })[settings.views] },
  { group: "Settings", id: "views-reset", title: "Forget which commands always show the original", note: () => Object.keys(settings.original).join(", ") },
  { group: "Settings", id: "keep-prompt", title: "Keep my prompt", note: () => (settings.keepPrompt ? "on, from the next tab" : "off") },
];
