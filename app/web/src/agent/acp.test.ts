import { expect, test } from "vitest";
import { Acp, heading, near, shape, update } from "./acp";
import { choices, empty, tell, type Talk, type Tool } from "./talk";

const text = (t: string) => ({ type: "text", text: t });
/** The page's end and the agent's, with nothing between them. */
async function setup() {
  let talk: Talk = { ...empty, agent: "antigravity" };
  const out: any[] = [], acp = new Acp((l) => out.push(l), (f) => { talk = f(talk); }, "antigravity");
  const flush = () => new Promise((r) => setTimeout(r)), answer = async (method: string, result: object, kind = "result") => { acp.hear({ id: out.findLast((m) => m.method === method).id, [kind]: result }); await flush(); };
  const up = (u: object) => acp.hear({ method: "session/update", params: { sessionId: "s", update: u } });
  const started = acp.start("/p");
  return { acp, out, up, answer, started, flush, get talk() { return talk; } };
}
async function ready() {
  const x = await setup();
  await x.answer("initialize", {});
  await x.answer("session/new", { sessionId: "s", configOptions: [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "plan", options: [{ value: "plan", name: "Plan" }] }] });
  return x;
}

test("it offers no files and no terminal, and starts in the tab's folder", async () => {
  const x = await ready();
  expect(x.out[0].params.clientCapabilities).toMatchObject({ fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  expect(x.out[1]).toMatchObject({ method: "session/new", params: { cwd: "/p", mcpServers: [] } });
  expect(x.talk.mode).toBe("plan");
});

test("a message written before it is ready waits for it", async () => {
  const x = await setup(), sent = x.acp.prompt("hi");
  expect(x.talk.items.map((i) => i.kind)).toEqual(["you"]);
  expect(x.out.some((m) => m.method === "session/prompt")).toBe(false);
  await x.answer("initialize", {}); await x.answer("session/new", { sessionId: "s" });
  expect(x.out.at(-1)).toMatchObject({ method: "session/prompt", params: { sessionId: "s", prompt: [text("hi")] } });
  x.up({ sessionUpdate: "agent_message_chunk", messageId: "a", content: text("Hel") }); x.up({ sessionUpdate: "agent_message_chunk", messageId: "a", content: text("lo") }); x.up({ sessionUpdate: "agent_message_chunk", messageId: "b", content: text("2") });
  expect(x.talk.items.slice(1).map((i) => i.kind === "reply" && i.text)).toEqual(["Hello", "2"]);
  expect(x.talk.state).toBe("working");
  await x.answer("session/prompt", { stopReason: "end_turn" }); await sent;
  expect(x.talk.state).toBe("ready");
});

test("a question gives its own choices back, and only for this session", async () => {
  const x = await ready();
  void x.acp.prompt("go"); await x.flush();
  const ask = (id: number, sessionId: string) => x.acp.hear({ id, method: "session/request_permission", params: { sessionId, toolCall: { toolCallId: "t", kind: "execute", title: "rm x", rawInput: { command: "rm x" } }, options: [{ optionId: "y", name: "Allow", kind: "allow_once" }, { optionId: "n", name: "Deny", kind: "reject_once" }] } });
  ask(8, "other");
  expect(x.out.at(-1)).toMatchObject({ id: 8, result: { outcome: { outcome: "cancelled" } } });
  ask(9, "s");
  const a = x.talk.asks[0];
  expect([a.name, a.input, (x.talk.items.at(-1) as Tool).state]).toEqual(["Bash", { command: "rm x" }, "asked"]);
  expect(choices(a)).toEqual([{ label: "Allow", decision: { option: "y", behavior: "allow" } }, { label: "Deny", decision: { option: "n", behavior: "deny" } }]);
  x.acp.decide(a.id, "n", true);
  expect(x.out.at(-1)).toEqual({ jsonrpc: "2.0", id: 9, result: { outcome: { outcome: "selected", optionId: "n" } } });
  x.up({ sessionUpdate: "tool_call_update", toolCallId: "t", status: "failed" });
  expect([x.talk.asks.length, (x.talk.items.at(-1) as Tool).state]).toEqual([0, "denied"]);
});

test("stopping answers what is open, and never with a yes", async () => {
  const x = await ready();
  void x.acp.prompt("go"); await x.flush();
  x.acp.hear({ id: 3, method: "session/request_permission", params: { sessionId: "s", toolCall: { toolCallId: "t", title: "x" }, options: [{ optionId: "y", name: "Allow", kind: "allow_once" }] } });
  x.acp.cancel();
  expect(x.out.slice(-2)).toEqual([{ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "s" } }, { jsonrpc: "2.0", id: 3, result: { outcome: { outcome: "cancelled" } } }]);
  expect(x.talk.asks).toEqual([]);
  await x.answer("session/prompt", { stopReason: "cancelled" });
  expect(x.talk.state).toBe("ready");
});

test("anything else it asks for is refused", async () => {
  const x = await ready();
  x.acp.hear({ id: 4, method: "fs/read_text_file", params: { path: "/etc/passwd" } });
  expect(x.out.at(-1)).toMatchObject({ id: 4, error: { code: -32601 } });
});

test("without a sign-in it says where to sign in", async () => {
  const x = await setup();
  await x.answer("initialize", {}); await x.answer("session/new", { code: -32000, message: "Authentication required" }, "error");
  expect(await x.started).toBe(false);
  expect(x.talk.items.at(-1)).toMatchObject({ kind: "note", tone: "bad", own: true });
});

test("calls become the tools the page knows", () => {
  const diff = (path: string, oldText: string | null, newText: string) => ({ type: "diff", path, oldText, newText });
  expect(shape({ toolCallId: "1", kind: "edit", content: [diff("/a", null, "x")] })).toMatchObject({ name: "Write", input: { file_path: "/a", content: "x" } });
  expect(shape({ toolCallId: "1", kind: "edit", content: [diff("/a", "1", "2")] })).toMatchObject({ name: "Edit", input: { old_string: "1", new_string: "2" } });
  expect(shape({ toolCallId: "1", kind: "read", locations: [{ path: "/a" }] }).name).toBe("Read");
  expect(shape({ toolCallId: "1", kind: "execute", title: "`ls -l`" }).input).toEqual({ command: "ls -l" });
  const step = shape({ toolCallId: "1", kind: "fetch", title: "Fetching x" });
  expect(tell({ ...step, state: "done", steps: 0 }).what).toBe("Fetching x");
});

test("an edit given as whole files shows the lines that changed", () => {
  const lines = Array.from({ length: 9000 }, (_, i) => `line ${i}`), after = lines.with(5000, "new");
  const [a, b] = near(lines.join("\n"), after.join("\n"));
  expect([a.split("\n").length, b.split("\n")[3]]).toEqual([7, "new"]);
  expect(near("a\nb", "a\nb\nc")).toEqual(["a\nb", "a\nb\nc"]);
});

test("a plan is one line that is kept up to date, and what isn't known changes nothing", () => {
  let t: Talk = empty;
  for (const status of ["pending", "completed"]) t = update(t, { sessionUpdate: "plan", entries: [{ content: "a", status }] }, new Map(), 1);
  expect(t.items.map((i) => (i as Tool).input.todos)).toEqual([[{ content: "a", status: "completed" }]]);
  expect(update(t, { sessionUpdate: "something_new" }, new Map(), 1)).toBe(t);
});

test("what it thinks about shows until it says or does something", () => {
  expect(heading("**Reading the config**\n\nI need to look at\n\n**Planning the change**\nFirst")).toBe("Planning the change");
  expect(heading("no heading, only *words*")).toBe("");
  expect(heading()).toBe("");
  const thought = (text: string) => ({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text } });
  let t = update(update(empty, thought("**Look"), new Map(), 0), thought("ing**\n"), new Map(), 0);
  expect(heading(t.thought)).toBe("Looking");
  expect(t.items).toEqual([]);
  t = update(t, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Here" } }, new Map(), 0);
  expect(t.thought).toBe("");
});
