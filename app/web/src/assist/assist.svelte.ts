// One conversation with the assistant, about one tab at a time. The agent asks for something; this does it,
// in the terminal the user sees or in Relay itself, and asks the user where that is due. The rules are here
// and in Go (internal/approve), never in what the assistant is told.
import { actions, app } from "../app.svelte";
import { blank, kinds } from "../connections";
import { ask } from "../control";
import { base } from "../format";
import type { Rec } from "../session/recorder";
import type { Connection, Session } from "../session/session.svelte";
import { runbookBlanks, type Runbook } from "../runbooks";
import { runbooks } from "../runbooks.svelte";
import { agents } from "../agent/agents";
import { settings, type Helper } from "../settings.svelte";
import { begins, clip, context, foreign, key, next, told, trouble, type Did, type Event, type Item, type Seen, type Shares } from "./chat";
import { controls, given } from "./controls";

export interface Place { place: "mac" | "remote" | "unknown"; doing: string; production: boolean; loose: boolean; reads: boolean; why: string; line: string }
interface Yes { yes: boolean; command?: string }
/** Something that waits for the user. */
export interface Ask {
  why: string; where: string; about: string;
  command?: string; changes?: [string, string, string][];
  action: string; strict: boolean; warn: boolean;
  answer: (a: Yes) => void;
}
type Result = { text: string; failed?: boolean };
const no = (text: string): Result => ({ text, failed: true });
const clock = (t = Date.now()) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const REJECTED = "The user rejected this.";
let ids = 0;

export class Chat {
  id = `${Date.now().toString(36)}-${++ids}`;
  agent: Helper = $state(settings.agent);
  items: Item[] = $state.raw([]);
  ask: Ask | undefined = $state.raw();
  working = $state(false);
  running: { command: string; since: number; how: string; where: string } | undefined = $state.raw();
  shares: Shares = $state({ ...settings.share });
  about: Rec | undefined = $state.raw(); // the command the next message is about, instead of the newest
  explainFor: Rec | undefined = $state.raw(); // the failed command being explained, until the next message
  place: Place | undefined = $state.raw();
  text = $state(""); // being written
  waits = $state(""); // sent while the last one was still being answered
  private session: string = crypto.randomUUID();
  private begun = false;
  private round = 0; // counts up when the user stops it, so nothing that was on its way goes on
  private queue: Promise<unknown> = Promise.resolve();
  private known = new Set<Rec>(); // commands it has seen already

  constructor(public tab: Session) {}

  get who() { return agents[this.agent].name; }
  get name() { const s = this.tab; return s.dialled || s.where || base(s.cwd); }
  private put(...more: Item[]) { this.items = [...this.items, ...more]; }
  private did(title: string, note: string, more: Partial<Did> = {}): number {
    const k = key();
    this.put({ kind: "did", key: k, title, note, state: "done", ...more });
    return k;
  }
  private update(k: number, more: Partial<Did>) { this.items = this.items.map((i) => (i.kind === "did" && i.key === k ? { ...i, ...more } : i)); }

  // --- talking ---------------------------------------------------------------------------------------------

  async send(text: string, explaining = false): Promise<void> {
    if (!text.trim() || !settings.connected[this.agent]) return;
    if (this.working) { this.waits = this.waits ? `${this.waits}\n${text}` : text; return; }
    if (!explaining) this.explainFor = undefined;
    this.put({ kind: "you", text, at: Date.now() });
    this.working = true;
    const about = this.about ?? this.newest, seen = this.seen(about);
    if (about && seen.last && !seen.last.running && this.known.has(about)) seen.last.text = "[you have seen this output]";
    const message = `${context(seen, this.shares)}\n\n${text}`;
    if (about && this.shares.last) this.known.add(about);
    this.about = undefined;
    try { await ask("assist-send", { chat: this.id, agent: this.agent, session: this.session, resume: this.begun, model: settings.model[this.agent], text: message }); }
    catch (e) { this.working = false; this.put({ kind: "note", bad: true, title: "The message wasn't sent.", text: (e as Error).message, again: text }); }
  }

  /** Asks why a command failed, with the cause and one command that fixes it. */
  explain(r: Rec) {
    this.explainFor = r;
    this.about = r;
    return this.send("Why did this fail? Explain the cause in one or two short sentences, then give one command that fixes it in a single ```sh code block. Don't run anything.", true);
  }
  /** Runs a suggested fix in the tab, under the same approval rules as any assistant command. */
  async runFix(command: string) {
    const line = command.trim();
    if (!line) return;
    await this.run(line, "A fix suggested for the failed command", () => true);
  }

  hear(e: Event) {
    if (e.line) {
      if (e.line.type === "system" && e.line.subtype === "init") this.begun = true;
      const theirs = begins(e.line), other = foreign(e.line);
      if (theirs) { this.session = theirs; this.begun = true; }
      if (other.length) { this.halt(); this.put({ kind: "note", bad: true, title: `Relay stopped ${this.who}.`, text: `It kept tools of its own (${other.slice(0, 3).join(", ")}), which the sidebar doesn't allow.` }); return; }
      const items = next(this.items, e.line);
      if (items !== this.items) this.items = items;
    }
    if (e.call) {
      const { id, tool, input } = e.call, round = this.round;
      // One at a time, in the order they came: a tab has one prompt.
      this.queue = this.queue.then(async () => {
        const r = round !== this.round ? no("The user stopped this.") : await this.perform(tool, input, () => round === this.round).catch((err: Error) => no(err.message));
        await ask("assist-answer", { chat: this.id, id, text: r.text, failed: !!r.failed }).catch(() => {});
      });
    }
    if (e.done) this.done(e.done);
  }
  private done(d: NonNullable<Event["done"]>) {
    this.working = false;
    if (d.stopped) return;
    if (/no conversation found|conversation \S+ not found/i.test(d.said)) { this.begun = false; this.session = crypto.randomUUID(); }
    const last = this.items.findLast((i) => i.kind === "you")?.text ?? "";
    if (d.code && !this.items.slice(this.items.findLastIndex((i) => i.kind === "you")).some((i) => i.kind === "note" && i.bad)) {
      this.put({ ...trouble(d.said, d.code, this.agent), again: last });
    }
    const more = this.waits;
    this.waits = "";
    if (more && !d.code) void this.send(more); else if (more) this.text = [more, this.text].filter(Boolean).join("\n");
  }

  /** Ends what it is doing, without a word. */
  private halt() {
    this.round++;
    this.ask?.answer({ yes: false });
    void ask("assist-stop", this.id);
    if (this.waits) { this.text = [this.waits, this.text].filter(Boolean).join("\n"); this.waits = ""; }
  }
  stop() {
    if (!this.working) return;
    const ran = this.running;
    if (ran) this.tab.send("\x03");
    this.halt();
    this.put({ kind: "note", title: `You stopped ${this.who} at ${clock()}`, text: `${ran ? "The command was cancelled with ⌃C. " : ""}Nothing else runs until you send a message.` });
  }
  takeOver() {
    if (!this.working) return this.tab.focus();
    const command = this.ask?.command;
    this.halt();
    if (command && !this.tab.occupied) this.tab.insert(command);
    this.put({ kind: "note", title: `You took over at ${clock()}`, text: `${command ? "The proposed command is in your prompt, unchanged. " : this.running ? "The command goes on. " : ""}${this.who} is paused and won't run anything until you send a message.` });
    this.tab.focus();
  }
  /** Another agent takes over with a conversation of its own: it knows nothing of this one. */
  use(agent: Helper) { if (agent === this.agent) return; this.clear(); this.agent = agent; }
  clear() { this.halt(); this.items = []; this.begun = false; this.session = crypto.randomUUID(); this.known.clear(); this.shares = { ...settings.share }; this.about = undefined; this.explainFor = undefined; }
  close() { if (this.working) this.halt(); }

  // --- what it sees ----------------------------------------------------------------------------------------

  private get commands() { return this.tab.recs.filter((r) => r.kind === "command" || r.kind === "login"); }
  get newest(): Rec | undefined { const c = this.tab.recorder?.cur; return c && this.tab.recorder.running ? c : this.commands.at(-1); }
  private look(r: Rec): Seen {
    const running = r === this.tab.recorder.cur;
    return { command: r.command || "(output)", where: [r.user, r.host, r.cwd].filter(Boolean).join(" "), running, exitCode: r.exitCode, seconds: Math.round((running ? Date.now() - r.startedAt : r.duration) / 100) / 10,
      text: running ? this.tab.liveText(300) : r.pieces.map((p) => p.text).join("\n") };
  }
  private seen(about = this.newest) {
    const s = this.tab, where = { mac: "on this Mac", remote: "on another machine", unknown: "in a shell Relay can't place" }[this.place?.place ?? (s.remote || s.where || s.dialled ? "remote" : "mac")];
    return { name: this.name, place: where, folder: s.cwd, doing: s.phase === "ended" ? "the session has ended" : s.running ? `running ${s.command}` : "", last: about && this.look(about), earlier: this.commands.filter((r) => r !== about).slice(-8).map((r) => this.look(r)) };
  }
  /** Where a command would run, and what Go makes of it. */
  async check(command = ""): Promise<Place> {
    const s = this.tab;
    const p = await ask<Place>("assist-check", { tab: s.tab, remote: s.remote || !!s.away || !!s.dialled, conn: s.conn?.id ?? "", command });
    return (this.place = p);
  }
  private spot(p: Place) {
    if (p.place === "mac") return `This Mac · ${this.tab.cwd}`;
    if (p.place === "remote") return `${this.name} · ${this.tab.cwd}`;
    return `Unknown shell${p.doing ? ` · started by ${p.doing}` : ""}`;
  }

  // --- what it may do --------------------------------------------------------------------------------------

  private approve(a: Omit<Ask, "answer" | "about"> & { about?: string }): Promise<Yes> {
    return new Promise((res) => {
      this.ask = { about: "", ...a, answer: (v) => { this.ask = undefined; res(v); } };
      if (app.current !== this.tab || !app.sidebar || app.side !== "assistant") app.current?.say(`${this.who} needs your OK${app.current === this.tab ? "" : ` in ${this.name}`}`);
    });
  }

  private async perform(tool: string, input: Record<string, any>, still: () => boolean): Promise<Result> {
    switch (tool) {
      case "run_command": return this.run(String(input.command ?? "").trim(), String(input.reason ?? ""), still);
      case "read_session": return this.read(Math.min(20, Math.max(1, +input.commands || 1)));
      case "list_connections": return { text: JSON.stringify(app.connections.map(shownConnection)) };
      case "open_connection": return this.open(String(input.name ?? ""), still);
      case "save_connection": return this.save(input);
      case "delete_connection": return this.remove(String(input.name ?? ""));
      case "get_settings": return { text: JSON.stringify(controls(actions).map((c) => ({ name: c.name, about: c.title, value: c.get(), possible: c.values }))) };
      case "change_setting": return this.change(String(input.name ?? ""), input.value);
      case "show": return this.show(String(input.what ?? ""));
      case "list_runbooks": {
        const list = await ask<Runbook[]>("runbooks");
        return { text: JSON.stringify(list.map((r) => ({ id: r.id, name: r.name, steps: r.steps.map((s) => ({ title: s.title, command: s.command })) }))) };
      }
      case "save_runbook": return this.saveRunbookTool(input);
      case "delete_runbook": return this.deleteRunbookTool(String(input.name ?? ""));
      case "run_runbook": return this.runRunbookTool(String(input.name ?? ""), (input.values ?? {}) as Record<string, string>, still);
    }
    return no("Relay has no such tool.");
  }

  private async read(n: number): Promise<Result> {
    const all = this.commands, cur = this.tab.recorder.cur;
    if (cur && this.tab.recorder.running) all.push(cur);
    const want = all.slice(-n), own = (r: Rec) => this.known.has(r) || this.tab.by.has(r);
    const hidden = want.filter((r) => !own(r) && !(r === want.at(-1) ? this.shares.last : this.shares.earlier));
    if (hidden.length) {
      const a = await this.approve({ why: "Not shared so far", where: this.name, command: undefined, changes: hidden.map((r) => ["Reads", "", r.command || "output"]), action: "Share", strict: false, warn: false });
      if (!a.yes) return no("The user doesn't share that.");
      this.shares.last = true;
      if (hidden.length > 1 || hidden[0] !== want.at(-1)) this.shares.earlier = true;
    }
    for (const r of want) this.known.add(r);
    this.did(`Read ${want.length === 1 ? "the last command" : `${want.length} commands`}`, "");
    const t = this.seen();
    return { text: [this.shares.host ? `${t.name}, ${t.place}, in ${t.folder}. ${t.doing || "Waiting at its prompt"}.` : "", ...want.map((r) => told(this.look(r), Math.max(2500, 24_000 / want.length)))].filter(Boolean).join("\n\n") || "Nothing has been run in this tab yet." };
  }

  private async run(command: string, reason: string, still: () => boolean): Promise<Result> {
    const s = this.tab;
    if (!command) return no("There is no command.");
    if (/[\x00-\x08\x0b-\x1f\x7f]/.test(command)) return no("The command has control characters in it.");
    let p = await this.check(command), how = "read-only, ran without asking", line = p.line;
    if (s.occupied) return no(s.occupied);
    if (!(p.reads && p.loose && !p.production) || (p.place === "mac" && settings.readAsk)) {
      for (;;) {
        const asked = p;
        const a = await this.approve({ why: p.production ? "Production" : p.reads ? "Only reads, but asks here" : p.why, where: this.spot(p), about: reason, command, action: "Run", strict: p.production || p.place === "unknown", warn: p.production });
        if (!a.yes) { if (still()) this.did(`Didn't run ${command}`, `rejected by you at ${clock()}`, { state: "failed" }); return no(`${REJECTED} Nothing was run.`); }
        if (a.command && a.command !== command) { reason = "Edited by the user."; command = a.command; }
        p = await this.check(command);
        // The tab went somewhere else while the question was open: the answer was about another place.
        if (p.place === asked.place && p.doing === asked.doing && p.production === asked.production) break;
      }
      how = `approved by you at ${clock()}`;
      line = command;
    }
    if (!still()) return no("The user stopped this.");
    if (s.occupied) return no(s.occupied);
    if (/\n/.test(line) && !s.term.modes.bracketedPasteMode) return no("This shell takes one line at a time.");

    const k = this.did(`Running ${command}`, how, { state: "running" }), since = Date.now(), edited = reason === "Edited by the user." ? `The user changed the command to: ${command}\n` : "";
    this.running = { command, since, how, where: this.spot(p) };
    const end = (text: string, note: string, ok: boolean, go?: () => void) => { this.running = undefined; this.update(k, { title: `${ok ? "Ran" : "Failed:"} ${command}`, note: `${how}${note}`, state: ok ? "done" : "failed", go }); return { text: edited + text }; };
    if (!s.integrated || s.running) {
      const r = await s.runBare(line, still);
      return end(`${r.back ? "" : "The prompt isn't back yet. So far:\n"}${clip(r.text) || "[no output]"}`, "", true);
    }
    const r = await s.runFor(line, this.agent);
    if (!r) { s.send("\x03"); return end("The shell didn't run it. It may wait for the rest, such as a closing quote. It was cancelled.", "", false); }
    this.known.add(r);
    const go = () => this.tab.reveal(r), over = s.over(r).then(() => end(told(this.look(r)), still() ? "" : ` · ${r.exitCode === 130 ? "stopped by you" : "you took over"}`, !r.exitCode, go));
    const slow = new Promise<Result>((res) => setTimeout(() => res({ text: `${edited}It is still running. Use read_session to look again later. So far:\n${told(this.look(r))}` }), 120_000));
    return Promise.race([over, slow]);
  }

  private find(name: string): Connection {
    const n = name.trim().toLowerCase(), all = app.connections, full = (c: Connection) => (c.folder ? `${c.folder}/${c.name}` : c.name).toLowerCase();
    const hits = all.filter((c) => full(c) === n || c.id === name), by = hits.length ? hits : all.filter((c) => c.name.toLowerCase() === n || c.alias.toLowerCase() === n);
    if (by.length === 1) return by[0];
    throw new Error(by.length ? `Several connections have that name: ${by.map(full).join(", ")}` : `No saved connection has the name ${name}. There are: ${all.map(full).join(", ") || "none"}`);
  }

  private async open(name: string, still: () => boolean): Promise<Result> {
    const c = this.find(name);
    if (c.protocol === "rdp") return no("Remote Desktop isn't available in this version.");
    const a = await this.approve({ why: "Opens a connection", where: c.folder ? `${c.folder} · ${kinds[c.protocol]}` : kinds[c.protocol], about: c.production ? "This is production." : "", changes: [["Runs", "", c.run]], action: "Open", strict: false, warn: c.production });
    if (!a.yes) return no(REJECTED);
    if (c.restored) { app.connect(c); return no("It came from a backup, so the user checks its command first. They have the question on screen."); }
    const was = this.tab, s = app.open({ kind: "saved", conn: c });
    was.chat = undefined;
    s.chat = this; // the conversation goes with it
    this.tab = s;
    this.place = undefined;
    this.did(`Opened ${c.name}`, `approved by you at ${clock()}`);
    for (let i = 0; i < 450 && still(); i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (s.phase === "ended") return no(`It didn't connect. ${this.newest ? clip(this.look(this.newest).text, 3000) : ""}`);
      if (s.phase === "live" && (s.integrated || s.plain || s.offer)) return { text: `${c.name} is open in a new tab, and this conversation is about that tab now. ${s.integrated ? "It is at its prompt." : "Its shell has no blocks, so wait for each command's output."}` };
    }
    return { text: "The tab is open, but it isn't at a prompt yet. The user may have to type a password there." };
  }

  private async save(input: Record<string, any>): Promise<Result> {
    const old = input.change ? this.find(String(input.change)) : undefined, c: Connection = { ...(old ?? blank(input.protocol ?? "ssh")) };
    if (old?.production && input.production === false) return no("Only the user can take the production mark off, in the connection's own form.");
    for (const f of ["name", "folder", "protocol", "host", "user", "port", "auth", "key", "forwardAgent", "instance", "region", "awsProfile", "command", "blocks", "production"] as const) if (f in input) (c as any)[f] = input[f];
    if (input.blocks === "ask") c.blocks = ""; // an empty choice isn't one every model takes
    if ("jump" in input) c.jump = input.jump ? this.find(String(input.jump)).id : "";
    if ("tunnels" in input) c.tunnels = (input.tunnels as any[]).map((t) => ({ type: t.type, listen: String(t.listen), target: t.target ?? "" }));
    const p = await ask<{ run: string; problem: string }>("preview", c);
    if (p.problem) return no(`That can't be saved: ${p.problem}`);
    const changes = differences(old, c);
    if (!changes.length) return { text: "Nothing would change." };
    if (p.run !== old?.run) changes.push(["Runs", old?.run ?? "", p.run]);
    const a = await this.approve({ why: old ? `Changes ${old.name}` : "Adds a connection", where: "Saved connections", changes, action: "Save", strict: !!old?.production, warn: !!old?.production });
    if (!a.yes) return no(REJECTED);
    await ask("save", c);
    await app.load();
    this.did(old ? `Changed ${c.name}` : `Added ${c.name}`, `approved by you at ${clock()}`);
    return { text: "Saved." };
  }

  private async remove(name: string): Promise<Result> {
    const c = this.find(name);
    const a = await this.approve({ why: `Deletes ${c.name}`, where: "Saved connections", about: "Open tabs stay open, and no key or known host is touched.", changes: [["Runs", "", c.run]], action: "Delete", strict: c.production, warn: true });
    if (!a.yes) return no(REJECTED);
    await ask("remove", c.id);
    await app.load();
    this.did(`Deleted ${c.name}`, `approved by you at ${clock()}`);
    return { text: "Deleted." };
  }

  private async change(name: string, value: unknown): Promise<Result> {
    const c = controls(actions).find((x) => x.name === name);
    if (!c) return no("There is no such setting. get_settings lists them. What the assistant itself may see and do is for the user alone to change, in Settings → Assistant.");
    const v = given(c, value), was = c.get(), say = (x: unknown) => (x === true ? "on" : x === false ? "off" : Array.isArray(x) ? x.join(", ") || "none" : String(x) || "none");
    if (JSON.stringify(v) === JSON.stringify(was)) return { text: "It is set to that already." };
    if (c.asks) {
      const a = await this.approve({ why: "Changes a setting", where: "Relay", changes: [[c.title, say(was), say(v)]], action: "Change", strict: false, warn: false });
      if (!a.yes) return no(REJECTED);
    }
    c.set(v);
    const k: number = this.did(`Changed ${c.title}: ${say(v)}`, c.asks ? `approved by you at ${clock()}` : "", { undo: () => { c.set(was); this.update(k, { note: "undone", undo: undefined }); } });
    return { text: `Changed from ${JSON.stringify(was)} to ${JSON.stringify(v)}.` };
  }

  private async saveRunbookTool(input: Record<string, any>): Promise<Result> {
    const steps = Array.isArray(input.steps) ? input.steps.map((s: any) => ({ id: String(s.id ?? ""), title: String(s.title ?? ""), command: String(s.command ?? "") })) : [];
    const draft: Runbook = { id: String(input.id ?? ""), name: String(input.name ?? "").trim(), steps };
    if (!draft.name || !steps.length) return no("A runbook needs a name and at least one step.");
    const changes: [string, string, string][] = [["Runbook", "", draft.name], ...steps.map((s, i): [string, string, string] => [`Step ${i + 1}`, "", s.title ? `${s.title}: ${s.command}` : s.command])];
    const a = await this.approve({ why: draft.id ? `Changes runbook ${draft.name}` : "Adds a runbook", where: "Relay", changes, action: "Save", strict: false, warn: false });
    if (!a.yes) return no(REJECTED);
    try {
      const saved = await ask<Runbook>("runbook-save", draft);
      void runbooks.load();
      this.did(`Saved runbook ${saved.name}`, `approved by you at ${clock()}`);
      return { text: `Saved runbook ${saved.name} (${saved.id}) with ${saved.steps.length} steps.` };
    } catch (e) { return no((e as Error).message); }
  }

  private async deleteRunbookTool(name: string): Promise<Result> {
    const all = await ask<Runbook[]>("runbooks");
    const hit = all.find((r) => r.id === name) ?? all.find((r) => r.name.toLowerCase() === name.trim().toLowerCase());
    if (!hit) return no(`No runbook is called ${name}.`);
    const a = await this.approve({ why: `Deletes runbook ${hit.name}`, where: "Relay", changes: hit.steps.map((s, i): [string, string, string] => [`Step ${i + 1}`, "", s.command]), action: "Delete", strict: false, warn: true });
    if (!a.yes) return no(REJECTED);
    await ask("runbook-remove", hit.id);
    void runbooks.load();
    this.did(`Deleted runbook ${hit.name}`, `approved by you at ${clock()}`);
    return { text: "Deleted." };
  }

  private async runRunbookTool(name: string, values: Record<string, string>, still: () => boolean): Promise<Result> {
    const all = await ask<Runbook[]>("runbooks");
    const hit = all.find((r) => r.id === name) ?? all.find((r) => r.name.toLowerCase() === name.trim().toLowerCase());
    if (!hit) return no(`No runbook is called ${name}.`);
    for (const b of runbookBlanks(hit.steps)) if (!values[b]?.trim()) return no(`Runbook ${hit.name} needs a value for {${b}}.`);
    if (this.tab.occupied) return no(this.tab.occupied);
    const p = await this.check("");
    const a = await this.approve({ why: "Runs a runbook", where: this.spot(p), changes: hit.steps.map((s, i) => [`Step ${i + 1}`, "", s.title ? `${s.title}: ${s.command}` : s.command]), action: "Run", strict: p.production, warn: p.production });
    if (!a.yes) return no(REJECTED);
    if (!still()) return no("The user stopped this.");
    const msg = await app.runRunbook(hit, values, { kind: "current" });
    this.did(`Ran runbook ${hit.name}`, msg);
    return { text: msg };
  }

  private show(what: string): Result {
    const all: Record<string, string> = { settings: "settings", shortcuts: "shortcuts", vault: "vault", connections: "connections", "new-connection": "new-connection", import: "import", backup: "backup", restore: "restore", "new-tab": "new-tab" };
    if (!Object.hasOwn(all, what)) return no("There is no such part.");
    if (app.asked) return no("The user has another question open.");
    app.do(all[what]);
    this.did(`Opened ${what.replace("-", " ")}`, "");
    return { text: "It is open for the user." };
  }
}

const FIELDS: [keyof Connection, string][] = [["name", "Name"], ["folder", "Folder"], ["protocol", "Type"], ["host", "Host"], ["user", "User"], ["port", "Port"], ["auth", "Signs in with"], ["key", "Key"], ["jump", "Jump host"], ["forwardAgent", "Server may use your ssh agent"],
  ["tunnels", "Port forwards"], ["instance", "Instance"], ["region", "Region"], ["awsProfile", "AWS profile"], ["command", "Command"], ["blocks", "Blocks"], ["production", "Production"]];
function differences(old: Connection | undefined, c: Connection): [string, string, string][] {
  const say = (x: Connection, f: keyof Connection) => {
    const v = x[f];
    if (f === "jump") return app.connections.find((j) => j.id === v)?.name ?? "";
    if (f === "tunnels") return x.tunnels.map((t) => `${t.type} ${t.listen}${t.target ? ` → ${t.target}` : ""}`).join(", ");
    if (f === "protocol") return kinds[x.protocol] ?? x.protocol;
    return typeof v === "boolean" ? (v ? "yes" : "") : v ? String(v) : "";
  };
  const from = old ?? { ...blank(c.protocol), protocol: "" };
  return FIELDS.map(([f, label]): [string, string, string] => [label, say(from, f), say(c, f)]).filter(([, a, b]) => a !== b);
}
/** A connection as the assistant reads it: what its form shows, with names instead of ids. */
function shownConnection(c: Connection) {
  const out: Record<string, unknown> = { runs: c.run };
  for (const [f] of FIELDS) { const v = f === "jump" ? app.connections.find((j) => j.id === c.jump)?.name : c[f]; if (v && !(Array.isArray(v) && !v.length)) out[f] = v; }
  return out;
}
