// A conversation with Claude Code, built from what its hooks report. Nothing here reads its screen, and an
// event that isn't known changes nothing. acp.ts makes the same of agents without a screen.
import type { AgentId } from "./agents";

export interface Heard { tab: string; id?: string; gone?: string; event?: Hook; start?: string /* the folder an agent starts in */; line?: object /* from one without a screen */ }
export interface Hook {
  hook_event_name: string; session_id?: string; agent_id?: string; cwd?: string; model?: string; permission_mode?: string;
  prompt?: string; source?: string; reason?: string; trigger?: string; message?: string; notification_type?: string;
  tool_name?: string; tool_input?: Record<string, any>; tool_use_id?: string; tool_response?: any; error?: string; error_details?: string; is_interrupt?: boolean; duration_ms?: number;
  permission_suggestions?: Change[];
  message_id?: string; index?: number; delta?: string; final?: boolean; last_assistant_message?: string;
}
/** A change to what Claude Code may do without asking, as it suggests it and takes it back. */
export interface Change { type: string; destination?: string; mode?: string; behavior?: string; directories?: string[]; rules?: { toolName: string; ruleContent?: string }[] }

export interface You { kind: "you"; key: number; text: string; at: number; sent?: boolean /* from here, and not heard back yet */ }
export interface Reply { kind: "reply"; key: number; id: string; parts: string[]; text: string; done: boolean }
export interface Tool { kind: "tool"; key: number; id: string; name: string; input: Record<string, any>; state: "running" | "asked" | "done" | "failed" | "denied" | "stopped"; at: number; ended: number; ms: number; result?: any; error: string; steps: number }
export interface Note { kind: "note"; key: number; tone: "" | "bad"; title: string; text: string; own?: boolean /* its own screen helps */ }
export type Item = You | Reply | Tool | Note;
export interface Ask { id: string; name: string; input: Record<string, any>; suggestions: Change[]; sub: boolean; tool?: string; options?: { id: string; name: string; no: boolean }[] }
/** Something to choose for the session, such as the model. */
export interface Choice { id: string; name: string; kind: string; now: string; all: (readonly [string, string])[] }

export interface Talk {
  agent: AgentId;
  items: Item[]; asks: Ask[];
  picks?: Choice[]; // only from an agent without a screen
  state: "ready" | "working" | "ended";
  cwd: string; model: string; mode: string;
  thought?: string; // what it says it is thinking about, until it says or does something
  elsewhere: string; // what Claude Code asks on its own screen only
  keys: number;
}
export const empty: Talk = { agent: "claude", items: [], asks: [], state: "ready", cwd: "", model: "", mode: "", elsewhere: "", keys: 0 };

const LATE = 300; // ms: a reply's text can arrive just after the tool that followed it
const KEPT = 2_000_000; // characters of one tool's output
const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const open = (i: Item): i is Tool => i.kind === "tool" && (i.state === "running" || i.state === "asked");

type Bare<T> = T extends Item ? Omit<T, "key"> : never;
const add = (t: Talk, item: Bare<Item>, at = t.items.length): Talk => ({ ...t, keys: t.keys + 1, items: t.items.toSpliced(at, 0, { ...item, key: t.keys } as Item) });
const change = (t: Talk, at: number, more: object): Talk => (at < 0 ? t : { ...t, items: t.items.with(at, { ...t.items[at], ...more } as Item) });
const note = (t: Talk, title: string, text = "", tone: Note["tone"] = "") => add(t, { kind: "note", tone, title, text });
/** Nothing runs or waits any more. */
export const settle = (t: Talk, at: number): Talk => ({ ...t, asks: [], elsewhere: "", items: t.items.some(open) ? t.items.map((i) => (open(i) ? { ...i, state: "stopped", ended: at, ms: at - i.at } : i)) : t.items });

export function next(t: Talk, h: Heard, at: number): Talk {
  if (h.gone) return drop(t, h.gone);
  const e = h.event, name = e?.hook_event_name;
  if (!e || !name) return t;
  if (name === "PermissionRequest") return asked(t, e, h.id ?? "");
  if (e.agent_id) { // a helper's own steps are only counted
    if (name !== "PreToolUse") return /^PostToolUse/.test(name) ? answeredThere(t, e) : t;
    const i = t.items.findLastIndex((x) => open(x) && helper(x.name));
    return change(t, i, { steps: i < 0 ? 0 : (t.items[i] as Tool).steps + 1 });
  }
  t = { ...t, cwd: e.cwd ?? t.cwd, model: e.model ?? t.model, mode: e.permission_mode ?? t.mode };
  switch (name) {
    case "SessionStart": {
      const begun: Talk = { ...settle(t, at), state: t.state === "ended" ? "ready" : t.state };
      if (e.source === "clear") return note({ ...begun, state: "ready" }, "New conversation", "Claude Code no longer sees what is above.");
      if (e.source === "resume" || e.source === "fork") return note({ ...begun, state: "ready" }, "Continuing an earlier conversation", "Its earlier messages are on Claude Code's own screen.");
      return { ...t, state: e.source === "compact" ? t.state : "ready" };
    }
    case "UserPromptSubmit": {
      const text = e.prompt ?? "", s: Talk = { ...(t.state === "working" ? t : settle(t, at)), state: "working", elsewhere: "" };
      // What was typed here is on the page already. It may have waited while Claude Code was busy, so it
      // moves to the end; several that waited can arrive as one.
      const here = s.items.filter((x): x is You => isSent(x) && text.includes((x as You).text.trim()));
      if (!here.length) return add(s, { kind: "you", text, at });
      return { ...s, items: [...s.items.filter((x) => !here.includes(x as You)), { ...here[0], text: here.length > 1 ? text : here[0].text, sent: false, at }] };
    }
    case "MessageDisplay": {
      const i = t.items.findLastIndex((x) => x.kind === "reply" && x.id === e.message_id);
      if (i < 0) {
        let to = t.items.length;
        while (to && (lateFor(t.items[to - 1], at) || isSent(t.items[to - 1]))) to--;
        return { ...add(t, { kind: "reply", id: e.message_id ?? "", ...said([], e) }, to), state: "working" };
      }
      return change(t, i, said((t.items[i] as Reply).parts, e));
    }
    case "PreToolUse":
      return { ...add(t, { kind: "tool", id: e.tool_use_id ?? "", name: e.tool_name ?? "", input: e.tool_input ?? {}, state: "running", at, ended: 0, ms: 0, error: "", steps: 0 }, t.items.length), state: "working" };
    case "PostToolUse": case "PostToolUseFailure": {
      const s = answeredThere(t, e), i = s.items.findLastIndex((x) => x.kind === "tool" && x.id === e.tool_use_id), was = s.items[i] as Tool;
      if (i < 0) return s;
      const failed = name === "PostToolUseFailure";
      return change(s, i, { state: e.is_interrupt ? "stopped" : failed ? "failed" : "done", ended: at, ms: e.duration_ms ?? at - was.at, input: e.tool_input ?? was.input, result: kept(was.name, e.tool_response), error: String(e.error ?? "").slice(0, KEPT) });
    }
    case "Stop": case "StopFailure": {
      let s: Talk = { ...settle(t, at), state: "ready" };
      const last = (e.last_assistant_message ?? "").trim();
      if (name === "StopFailure") return note(s, problems[e.error ?? ""] ?? "Claude Code stopped with an error", e.error_details || last, "bad");
      const from = s.items.findLastIndex((x) => x.kind === "you" && !x.sent);
      // Versions that don't report replies as they are written still give the last one here.
      if (last && !s.items.slice(from + 1).some((x) => x.kind === "reply" && x.text.trim())) s = add(s, { kind: "reply", id: "", parts: [last], text: last, done: true });
      return s;
    }
    case "Interrupt":
      if (e.source && e.source !== "user") return { ...settle(t, at), state: "ready" };
      return note({ ...settle(t, at), state: "ready" }, `Interrupted by you at ${clock(at)}`);
    case "Notification": // a question Relay was also asked is on the page already
      if (t.asks.length || !/^(permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input)$/.test(e.notification_type ?? "")) return t;
      return { ...t, elsewhere: e.message || "Claude Code is asking something" };
    case "PreCompact": return note(t, "Summarising the conversation", e.trigger === "auto" ? "It had become too long for the model." : "");
    case "PostCompact": return note(t, "Summarised", "Claude Code continues from a summary of what is above.");
    case "SessionEnd": t = { ...t, items: t.items.filter((i) => !isSent(i)) }; if (/^(clear|resume)$/.test(e.reason ?? "")) return settle(t, at); // another follows at once
      return { ...settle(t, at), state: "ended" };
  }
  return t;
}

const isSent = (i: Item) => i.kind === "you" && !!i.sent;
const lateFor = (i: Item, at: number): boolean => i.kind === "tool" && (i.state === "running" || i.state === "asked" || (i.state !== "stopped" && at - i.ended < LATE));
function said(parts: string[], e: Hook) {
  const all = parts.slice();
  all[e.index ?? all.length] = e.delta ?? "";
  return { parts: all, text: Array.from(all, (p) => p ?? "").join(""), done: !!e.final };
}

function asked(t: Talk, e: Hook, id: string): Talk {
  const ask: Ask = { id, name: e.tool_name ?? "", input: e.tool_input ?? {}, suggestions: e.permission_suggestions ?? [], sub: !!e.agent_id };
  const i = e.agent_id ? -1 : t.items.findLastIndex((x) => x.kind === "tool" && x.state === "running" && x.name === ask.name && same(x.input, ask.input));
  return { ...change(t, i, { state: "asked" }), mode: e.permission_mode ?? t.mode, asks: [...t.asks, ask], elsewhere: "", state: "working" };
}
/** A tool that has run was allowed, perhaps on Claude Code's own screen. */
function answeredThere(t: Talk, e: Hook): Talk {
  const i = t.asks.findIndex((a) => a.name === e.tool_name && (same(a.input, e.tool_input) || a.name === "AskUserQuestion" || a.name === "ExitPlanMode"));
  return i < 0 ? t : { ...t, asks: t.asks.toSpliced(i, 1) };
}
/** The question is answered, or no longer waits. */
export function drop(t: Talk, id: string, state: "running" | "denied" = "running"): Talk {
  const ask = t.asks.find((a) => a.id === id);
  if (!ask) return t;
  const i = ask.sub ? -1 : t.items.findIndex((x) => x.kind === "tool" && ask.tool !== undefined ? x.id === ask.tool : x.kind === "tool" && x.state === "asked" && x.name === ask.name && same(x.input, ask.input));
  return { ...change(t, i, { state, ended: Date.now() }), asks: t.asks.filter((a) => a !== ask) };
}
/** What was typed here shows at once. Claude Code confirms it when it gets to it. */
export const sent = (t: Talk, text: string, at: number): Talk => add(t, { kind: "you", text, at, sent: true });
export const unsent = (t: Talk, text: string): Talk => ({ ...t, items: t.items.filter((x) => !(isSent(x) && (x as You).text === text)) });

const problems: Record<string, string> = {
  rate_limit: "You have reached a usage limit", authentication_failed: "Claude Code isn't signed in", oauth_org_not_allowed: "Your organisation doesn't allow this sign-in", account_on_hold: "This account is on hold",
  billing_error: "There is a billing problem with this account", model_not_found: "That model isn't available", server_error: "Claude's servers had a problem", max_output_tokens: "The reply was too long and was cut off", cloud_credential_error: "The cloud credentials didn't work",
};

// --- tools, in words ----------------------------------------------------------------------------------------

export const helper = (name: string) => name === "Task" || name === "Agent";
const edits = (name: string) => /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name);
export const reads = (name: string) => /^(Read|Grep|Glob|LS)$/.test(name);

/** Only what may be shown: a file that was read is in the folder already, and can be large. */
function kept(name: string, r: any): any {
  if (name === "Read") return undefined;
  if (typeof r === "string") return r.slice(0, KEPT);
  if (r && typeof r === "object" && !Array.isArray(r)) {
    const { originalFile: _, ...rest } = r;
    for (const k of ["stdout", "stderr"]) if (typeof rest[k] === "string" && rest[k].length > KEPT) rest[k] = rest[k].slice(-KEPT);
    return rest;
  }
  return r;
}

export const short = (path: string, cwd: string) => (cwd && path.startsWith(cwd.replace(/\/$/, "") + "/") ? path.slice(cwd.replace(/\/$/, "").length + 1) : path);
const firstLine = (s: string) => { const l = s.trim().split("\n"); return l.length > 1 ? `${l[0]} …` : l[0]; };
const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };

/** What a tool does: the words before, what it acts on, and what came of it. */
export function tell(x: Pick<Tool, "name" | "input" | "state" | "steps" | "result">, cwd = ""): { did: string; what: string; more: string } {
  const i = x.input, now = x.state === "running", want = x.state === "asked" || x.state === "denied", pick = (ing: string, ed: string, to: string) => (now ? ing : want ? to : ed);
  const file = short(String(i.file_path ?? i.notebook_path ?? i.path ?? ""), cwd);
  if (x.name === "Bash") return { did: pick("Running", "Ran", "Run"), what: firstLine(String(i.command ?? "")), more: "" };
  if (edits(x.name)) {
    const d = x.state === "done" || want || now ? diff(x) : [], plus = d.filter((l) => l[0] === "+").length, minus = d.filter((l) => l[0] === "-").length;
    const made = x.name === "Write" && !minus;
    return { did: made ? pick("Writing", "Wrote", "Write") : pick("Editing", "Edited", "Edit"), what: file, more: plus || minus ? [plus && `+${plus}`, minus && `−${minus}`].filter(Boolean).join(" ") : "" };
  }
  if (x.name === "Read") return { did: pick("Reading", "Read", "Read"), what: file, more: "" };
  if (x.name === "Grep") return { did: pick("Searching for", "Searched for", "Search for"), what: `“${i.pattern ?? ""}”`, more: "" };
  if (x.name === "Glob") return { did: pick("Looking for", "Looked for", "Look for"), what: String(i.pattern ?? ""), more: "" };
  if (x.name === "LS") return { did: pick("Listing", "Listed", "List"), what: file, more: "" };
  if (x.name === "WebFetch") return { did: pick("Reading", "Read", "Read"), what: host(String(i.url ?? "")), more: "" };
  if (x.name === "WebSearch") return { did: pick("Searching the web for", "Searched the web for", "Search the web for"), what: `“${i.query ?? ""}”`, more: "" };
  if (helper(x.name)) return { did: pick("Helper working on", "Helper finished", "Start a helper for"), what: String(i.description ?? i.subagent_type ?? ""), more: x.steps ? `${x.steps} ${x.steps === 1 ? "step" : "steps"}` : "" };
  if (x.name === "AskUserQuestion") {
    const answers = Object.values((x.result?.answers ?? i.answers ?? {}) as Record<string, string>);
    return { did: "Asked", what: (i.questions ?? []).map((q: any) => q.question).join(" "), more: answers.join(", ") };
  }
  if (x.name === "ExitPlanMode") return { did: pick("Made", "Made", "Made"), what: "a plan", more: x.state === "denied" ? "kept planning" : "" };
  if (x.name === "TodoWrite") { const l = (i.todos ?? []) as { status: string }[]; return { did: "Updated", what: "the task list", more: l.length ? `${l.filter((t) => t.status === "completed").length} of ${l.length} done` : "" }; }
  if (x.name === "Skill") return { did: pick("Using", "Used", "Use"), what: `the ${i.skill ?? i.command ?? ""} skill`, more: "" };
  if (x.name === "Step") return { did: "", what: String(i.title ?? ""), more: "" };
  const mcp = /^mcp__(.+?)__(.+)$/.exec(x.name);
  return { did: pick("Using", "Used", "Use"), what: mcp ? `${mcp[2].replace(/_/g, " ")} from ${mcp[1].replace(/_/g, " ")}` : x.name, more: "" };
}

/** An edit as lines that begin with +, - or a space, with "@" between places. */
export function diff(x: Pick<Tool, "name" | "input" | "result">): string[] {
  const patch = x.result?.structuredPatch as { lines: string[]; newStart: number }[] | undefined;
  if (patch?.length) return patch.flatMap((h, n) => (n ? [`@${h.newStart}`, ...h.lines] : h.lines)).filter((l) => l[0] !== "\\");
  const i = x.input, lines = (s: unknown, sign = "") => (s ? String(s).replace(/\n$/, "").split("\n").map((l) => sign + l) : []);
  if (x.name === "Write") return lines(i.content, "+");
  if (x.name === "NotebookEdit") return lines(i.new_source, "+");
  const each = (x.name === "MultiEdit" ? i.edits : [i]) as { old_string?: string; new_string?: string }[];
  return (each ?? []).flatMap((e, n) => [...(n ? ["@"] : []), ...compare(lines(e.old_string), lines(e.new_string))]);
}
/** The lines that differ, among the ones that stay. */
function compare(a: string[], b: string[]): string[] {
  if (a.length * b.length > 1_000_000) return [...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
  const w = b.length + 1, most = new Uint32Array((a.length + 1) * w); // longest common part of what is left
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) most[i * w + j] = a[i] === b[j] ? most[(i + 1) * w + j + 1] + 1 : Math.max(most[(i + 1) * w + j], most[i * w + j + 1]);
  const out: string[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push(` ${a[i++]}`); j++; }
    else if (i < a.length && (j === b.length || most[(i + 1) * w + j] >= most[i * w + j + 1])) out.push(`-${a[i++]}`);
    else out.push(`+${b[j++]}`);
  }
  return out;
}

/** What a tool answered, as text. */
export function output(x: Pick<Tool, "name" | "input" | "result" | "error">): string {
  const r = x.result;
  if (x.error) return x.error;
  if (r === undefined || r === null) return "";
  if (typeof r === "string") return r;
  if (typeof r.stdout === "string") return [r.stdout, r.stderr].filter(Boolean).join("\n").replace(/\s+$/, "");
  const content = Array.isArray(r) ? r : r.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content) && content.some((c) => c?.type === "text")) return content.map((c) => c.text ?? `(${c.type})`).join("\n");
  if (typeof r.result === "string") return r.result;
  return JSON.stringify(r, null, 2);
}

/** What a tool shows once it is opened, beside its own line. */
export function hidden(t: Tool): string {
  const command = t.name === "Bash" ? String(t.input.command ?? "").trim() : "", lines = t.error ? [] : diff(t);
  const todos = t.name === "TodoWrite" ? ((t.input.todos as { content: string }[]) ?? []).map((d) => d.content) : [];
  // eslint-disable-next-line no-control-regex
  const rest = lines.length ? lines.filter((l) => l[0] !== "@").map((l) => l.slice(1)).join("\n") : todos.length ? todos.join("\n") : t.name === "ExitPlanMode" ? String(t.input.plan ?? "") : output(t).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  return [/\n/.test(command) ? command : "", rest].filter(Boolean).join("\n");
}

/** Items as the page shows them: files read one after another share a line. */
export type Row = { key: number; item: Item } | { key: number; reads: Tool[] };
export function rows(items: Item[]): Row[] {
  const out: Row[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.kind === "tool" && reads(item.name) && item.state === "done") {
      if (last && "reads" in last) last.reads.push(item); else out.push({ key: item.key, reads: [item] });
    } else if (item.kind !== "reply" || item.text.trim()) out.push({ key: item.key, item });
  }
  return out;
}
export function tellReads(l: Tool[], cwd: string): string {
  if (l.length === 1) { const s = tell(l[0], cwd); return `${s.did} ${s.what}`; }
  const files = new Set(l.filter((x) => x.name === "Read").map((x) => x.input.file_path)).size, found = l.filter((x) => x.name !== "Read").map((x) => tell(x, cwd).what);
  return [files ? `Read ${files} ${files === 1 ? "file" : "files"}` : "", found.length ? `searched for ${found.slice(0, 3).join(", ")}${found.length > 3 ? ` and ${found.length - 3} more` : ""}` : ""].filter(Boolean).join(" · ").replace(/^s/, "S");
}

// --- questions ----------------------------------------------------------------------------------------------

/** A suggested change, as the end of "Yes, and …". */
export function suggest(c: Change, cwd = ""): string {
  const where = { session: " in this session", localSettings: " in this project", projectSettings: " in this project, for everyone", userSettings: " everywhere" }[c.destination ?? ""] ?? "";
  if (c.type === "addRules" && c.behavior === "allow" && c.rules?.length) return `always allow ${c.rules.map((r) => (r.ruleContent ? r.ruleContent.replace(/:\*$/, " …") : r.toolName)).join(", ")}${where}`;
  if (c.type === "addDirectories" && c.directories?.length) return `allow work in ${c.directories.map((d) => short(d, cwd)).join(", ")}${where}`;
  if (c.type === "setMode" && c.mode === "acceptEdits") return `accept edits without asking${where}`;
  return "";
}
export interface Option { label: string; note?: string; decision?: object; type?: "answer" | "reason" }

/** The choices for a permission question. "No" keeps Claude Code going; Esc stops it, as on its own screen. */
export function choices(a: Ask, cwd = ""): Option[] {
  if (a.options) return a.options.map((o) => ({ label: o.name, decision: { option: o.id, behavior: o.no ? "deny" : "allow" } }));
  if (a.name === "ExitPlanMode") {
    const yes = (mode: string) => ({ behavior: "allow", updatedInput: a.input, updatedPermissions: [{ type: "setMode", mode, destination: "session" }] });
    return [{ label: "Yes, and ask before each edit", decision: yes("default") }, { label: "Yes, and accept edits without asking", decision: yes("acceptEdits") }, { label: "No, keep planning", type: "reason" }];
  }
  const more = a.suggestions.map((c) => ({ c, says: suggest(c, cwd) })).filter((s) => s.says);
  return [{ label: "Yes", decision: { behavior: "allow" } }, ...more.map(({ c, says }) => ({ label: `Yes, and ${says}`, decision: { behavior: "allow", updatedPermissions: [c] } })), { label: "No, and say what to do instead", type: "reason" as const }];
}
export const refuse = (reason: string) => ({ behavior: "deny", message: reason.trim() ? `The user said no, and: ${reason.trim()}` : "The user said no." });
export interface Question { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] }
export const replies = (a: Ask, answers: Record<string, string>) => ({ behavior: "allow", updatedInput: { ...a.input, answers } });

const modes: Record<string, string> = { default: "ask before edits", manual: "ask before edits", acceptEdits: "accept edits", plan: "plan", auto: "auto", dontAsk: "don't ask", bypassPermissions: "bypass permissions" };
export const modeName = (m: string) => modes[m] ?? m;
/** "claude-haiku-5-5" as "haiku 5.5". */
export const modelName = (m: string) => { const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(m); return x ? `${x[1]} ${x[2]}${x[3] ? `.${x[3]}` : ""}` : m; };
/** Whether the foot of Claude Code's screen belongs to a dialog. Some, such as an offer to install a plugin, are
 *  shown without any hook, and would take what is typed here as their answer. */
export const dialogOn = (foot: string) => /\b(enter to (confirm|select|continue)|esc to (cancel|exit|close|go back))\b/i.test(foot);
/** The mode named at the foot of Claude Code's screen, for right after it was changed there. */
export function modeOn(foot: string): string | undefined {
  return /accept edits on/i.test(foot) ? "acceptEdits" : /plan mode on/i.test(foot) ? "plan" : /auto mode on/i.test(foot) ? "auto" : /bypass permissions on/i.test(foot) ? "bypassPermissions" : undefined;
}
