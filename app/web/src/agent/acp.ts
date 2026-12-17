// An agent that speaks the Agent Client Protocol (agentclientprotocol.com): lines of JSON, both ways. What it
// reports becomes the same conversation that Claude Code's hooks make. Relay offers it no files and no terminal:
// it uses its own tools, and asks before it does what its own settings say to ask about.
import { agents } from "./agents";
import { drop, settle, type Ask, type Item, type Choice, type Note, type Talk, type Tool } from "./talk";

interface Content { type: string; text?: string; path?: string; oldText?: string | null; newText?: string; content?: { type: string; text?: string } }
interface Call { toolCallId: string; title?: string; kind?: string; status?: string; content?: Content[]; locations?: { path: string }[]; rawInput?: any; rawOutput?: any }
interface Select { id: string; name: string; category?: string; type: string; currentValue: string; options: ({ value: string; name: string } | { options: { value: string; name: string }[] })[] }
interface Message { id?: number | string; method?: string; params?: any; result?: any; error?: { code: number; message: string } }

const SIGN_IN = -32000;
const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
type Bare<T> = T extends Item ? Omit<T, "key"> : never;
const add = (t: Talk, item: Bare<Item>): Talk => ({ ...t, keys: t.keys + 1, items: [...t.items, { ...item, key: t.keys } as Item] });
const put = (t: Talk, at: number, more: object): Talk => ({ ...t, items: t.items.with(at, { ...t.items[at], ...more } as Item) });
const note = (t: Talk, title: string, text = "", tone: Note["tone"] = "", own = false) => add(t, { kind: "note", tone, title, text, own });

/** The lines two texts don't share, with a few around them: an edit can come as the whole file before and after. */
export function near(before: string, after: string, keep = 3): [string, string] {
  const a = before.split("\n"), b = after.split("\n");
  let from = 0, same = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  while (same < a.length - from && same < b.length - from && a[a.length - 1 - same] === b[b.length - 1 - same]) same++;
  const cut = (l: string[]) => l.slice(Math.max(0, from - keep), l.length - Math.max(0, same - keep)).join("\n");
  return [cut(a), cut(b)];
}

/** A call in the words the page already has for Claude Code's tools. */
export function shape(c: Call): Shape {
  const raw = c.rawInput && typeof c.rawInput === "object" ? c.rawInput : {}, diffs = (c.content ?? []).filter((x) => x.type === "diff");
  const text = (c.content ?? []).map((x) => (x.type === "content" && x.content?.type === "text" ? x.content.text : "")).filter(Boolean).join("\n")
    || (typeof c.rawOutput === "string" ? c.rawOutput : typeof c.rawOutput?.output === "string" ? c.rawOutput.output : "");
  const path = c.locations?.[0]?.path, title = (c.title ?? "").replace(/`/g, "");
  if (diffs.length) {
    const edits = diffs.map((d) => { const [old_string, new_string] = near(d.oldText ?? "", d.newText ?? ""); return { old_string, new_string }; });
    if (diffs.length > 1) return { name: "MultiEdit", input: { file_path: [...new Set(diffs.map((d) => d.path))].join(", "), edits }, text };
    return diffs[0].oldText ? { name: "Edit", input: { file_path: diffs[0].path, ...edits[0] }, text } : { name: "Write", input: { file_path: diffs[0].path, content: diffs[0].newText ?? "" }, text };
  }
  const command = raw.command ?? raw.CommandLine ?? raw.commandLine;
  if (c.kind === "execute") return { name: "Bash", input: { command: typeof command === "string" ? command : title }, text };
  if (c.kind === "read" && path) return { name: "Read", input: { file_path: path }, text: "" };
  return { name: "Step", input: { title: title || path || "a step" }, text };
}
interface Shape { name: string; input: Record<string, any>; text: string }

/** The heading of the newest thought, if it has one. */
export const heading = (thought = "") => [...thought.matchAll(/(?:^|\n)\s*(?:\*\*([^*\n]+)\*\*|#+ ([^\n]+)(?=\n))/g)].map((m) => (m[1] ?? m[2]).trim()).at(-1) ?? "";

/** What one update changes. An update that isn't known changes nothing. */
export function update(t: Talk, u: any, calls: Map<string, Call>, at: number): Talk {
  if (t.thought && /^(agent_message_chunk|tool_call)$/.test(u?.sessionUpdate)) t = { ...t, thought: "" };
  switch (u?.sessionUpdate) {
    case "agent_thought_chunk": return u.content?.type === "text" && u.content.text ? { ...t, thought: ((t.thought ?? "") + u.content.text).slice(-4000) } : t;
    case "agent_message_chunk": {
      if (u.content?.type !== "text" || !u.content.text) return t;
      const i = t.items.length - 1, last = t.items[i];
      if (last?.kind === "reply" && (!u.messageId || !last.id || last.id === u.messageId)) return put(t, i, { text: last.text + u.content.text, id: u.messageId ?? last.id });
      return add(t, { kind: "reply", id: u.messageId ?? "", parts: [], text: u.content.text, done: false });
    }
    case "tool_call": case "tool_call_update": return tool(t, u, calls, at);
    case "plan": {
      const todos = (u.entries ?? []).map((e: any) => ({ content: String(e.content ?? ""), status: String(e.status ?? "") }));
      const from = t.items.findLastIndex((i) => i.kind === "you"), i = t.items.findIndex((x, n) => n > from && x.kind === "tool" && x.name === "TodoWrite");
      if (i >= 0) return put(t, i, { input: { todos } });
      return add(t, { kind: "tool", id: "", name: "TodoWrite", input: { todos }, state: "done", at, ended: at, ms: 0, error: "", steps: 0 });
    }
    case "current_mode_update": return { ...t, mode: u.currentModeId ?? t.mode };
    case "config_option_update": return picks(t, u.configOptions);
    case "notice": return note(t, String(u.title ?? ""), String(u.description ?? ""), u.severity === "error" ? "bad" : "");
  }
  return t;
}

function tool(t: Talk, u: Call, calls: Map<string, Call>, at: number): Talk {
  if (!u.toolCallId) return t;
  const was = calls.get(u.toolCallId), c = { ...was, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== null && v !== undefined)) } as Call;
  calls.set(c.toolCallId, c);
  const { name, input, text } = shape(c), i = t.items.findLastIndex((x) => x.kind === "tool" && x.id === c.toolCallId), old = t.items[i] as Tool | undefined;
  const over = c.status === "completed" || c.status === "failed", state: Tool["state"] = old?.state === "denied" || old?.state === "stopped" ? old.state : over ? (c.status === "failed" ? "failed" : "done") : old?.state ?? "running";
  const now = { name, input, state, result: text || undefined, error: c.status === "failed" ? text || "It didn't say why." : "", ...(over && !old?.ended ? { ended: at, ms: at - (old?.at ?? at) } : {}) };
  return i < 0 ? add(t, { kind: "tool", id: c.toolCallId, at, ended: 0, ms: 0, steps: 0, ...now }) : put(t, i, now);
}

function picks(t: Talk, options: Select[] | undefined): Talk {
  if (!Array.isArray(options)) return t;
  const all: Choice[] = options.filter((o) => o.type === "select").map((o) => ({ id: o.id, name: o.name, kind: o.category ?? "", now: o.currentValue, all: o.options.flatMap((x) => ("options" in x ? x.options : [x])).map((x) => [x.value, x.name] as const) }));
  return { ...t, picks: all, mode: all.find((p) => p.kind === "mode")?.now ?? t.mode };
}

export class Acp {
  private ids = 0;
  private waits = new Map<number, { done: (r: any) => void; failed: (e: { code: number; message: string }) => void }>();
  private asked = new Map<string, number | string>(); // the page's name for a question → the agent's
  private calls = new Map<string, Call>();
  private session = "";
  private turns = 0;
  private ready?: Promise<boolean>;
  private who: string;

  constructor(private send: (line: object) => void, private change: (f: (t: Talk) => Talk) => void, agent: keyof typeof agents, private version = "") { this.who = agents[agent].name; }

  private call(method: string, params: object, limit = 0): Promise<any> {
    const id = ++this.ids;
    return new Promise((done, no) => {
      const timer = limit ? setTimeout(() => { if (this.waits.delete(id)) no({ code: 0, message: `${this.who} didn't answer.` }); }, limit) : undefined;
      this.waits.set(id, { done: (r) => { clearTimeout(timer); done(r); }, failed: (e) => { clearTimeout(timer); no(e); } });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  start(cwd: string): Promise<boolean> {
    return (this.ready = (async () => {
      try {
        await this.call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, session: { notices: {} } }, clientInfo: { name: "relay", title: "Relay", version: this.version } }, 30_000);
        const s = await this.call("session/new", { cwd, mcpServers: [] }, 60_000);
        this.session = s.sessionId;
        this.change((t) => picks({ ...t, mode: s.modes?.currentModeId ?? t.mode }, s.configOptions));
        return true;
      } catch (e) { this.trouble(e as { code: number; message: string }); return false; }
    })());
  }

  private trouble(e: { code: number; message: string }) {
    this.change((t) => (e.code === SIGN_IN ? note(t, `${this.who} isn't signed in.`, `Sign in on its own screen, then start it again. Relay has no part in that.`, "bad", true) : note(t, `${this.who} had a problem.`, e.message ?? "", "bad")));
  }

  /** Sends a message. While it works, the agent takes it into what it is doing. */
  async prompt(text: string) {
    this.turns++;
    this.change((t) => ({ ...add(t, { kind: "you", text, at: Date.now() }), state: "working" }));
    let why = "";
    if (await this.ready) {
      try { why = (await this.call("session/prompt", { sessionId: this.session, prompt: [{ type: "text", text }] })).stopReason; }
      catch (e) { this.trouble(e as { code: number; message: string }); }
    }
    const left = --this.turns;
    this.change((t) => {
      if (why === "max_tokens" || why === "max_turn_requests") t = note(t, "It stopped at a limit", why === "max_tokens" ? "The reply became too long." : "It had taken as many steps as it may. Send a message to go on.");
      if (why === "refusal") t = note(t, `${this.who} won't continue with this`);
      return left ? t : { ...settle(t, Date.now()), thought: "", state: t.state === "ended" ? "ended" : "ready" };
    });
  }

  /** Stops what it is doing. Every open question is answered with that. */
  cancel() {
    if (!this.session || !this.turns) return;
    this.send({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: this.session } });
    for (const id of [...this.asked.keys()]) this.reply(id, { outcome: "cancelled" });
    this.change((t) => note(settle(t, Date.now()), `Interrupted by you at ${clock(Date.now())}`));
  }

  private reply(id: string, outcome: object) {
    const theirs = this.asked.get(id);
    if (theirs === undefined) return;
    this.asked.delete(id);
    this.send({ jsonrpc: "2.0", id: theirs, result: { outcome } });
  }
  decide(id: string, optionId: string, no: boolean) {
    this.reply(id, { outcome: "selected", optionId });
    this.change((t) => drop(t, id, no ? "denied" : "running"));
  }

  async pick(configId: string, value: string) {
    if (!this.session) return;
    try { const r = await this.call("session/set_config_option", { sessionId: this.session, configId, value }); this.change((t) => picks(t, r?.configOptions)); }
    catch (e) { this.trouble(e as { code: number; message: string }); }
  }

  hear(m: Message) {
    if (m.method && m.id !== undefined) {
      if (m.method === "session/request_permission" && m.params?.sessionId === this.session && Array.isArray(m.params.options)) return this.permission(m.id, m.params);
      if (m.method === "session/request_permission") return this.send({ jsonrpc: "2.0", id: m.id, result: { outcome: { outcome: "cancelled" } } });
      return this.send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Relay doesn't offer this" } });
    }
    if (m.method === "session/update") { if (m.params?.sessionId === this.session) this.change((t) => update(t, m.params.update, this.calls, Date.now())); return; }
    const w = typeof m.id === "number" ? this.waits.get(m.id) : undefined;
    if (!w) return;
    this.waits.delete(m.id as number);
    if (m.error) w.failed(m.error); else w.done(m.result ?? {});
  }

  private permission(id: number | string, p: any) {
    const mine = `acp-${id}`, call = p.toolCall ?? {};
    this.asked.set(mine, id);
    this.change((t) => {
      t = tool(t, { ...call, toolCallId: call.toolCallId ?? mine }, this.calls, Date.now());
      const i = t.items.findLastIndex((x) => x.kind === "tool" && x.id === (call.toolCallId ?? mine)), x = t.items[i] as Tool;
      const ask: Ask = { id: mine, tool: x.id, name: x.name, input: x.input, suggestions: [], sub: false, options: p.options.map((o: any) => ({ id: String(o.optionId), name: String(o.name), no: /^reject/.test(o.kind ?? "") })) };
      return { ...put(t, i, { state: "asked" }), asks: [...t.asks, ask], state: "working" };
    });
  }
}
