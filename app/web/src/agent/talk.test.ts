import { describe, expect, it } from "vitest";
import { choices, dialogOn, diff, drop, empty, hidden, modelName, next, output, refuse, replies, rows, sent, suggest, tell, tellReads, type Hook, type Reply, type Talk, type Tool } from "./talk";

const play = (events: [number, Partial<Hook> & { hook_event_name: string }, string?][], from: Talk = empty) => events.reduce((t, [at, event, id]) => next(t, { tab: "1", id, event }, at), from);
const line = (t: Talk) => t.items.map((i) => (i.kind === "tool" ? `${i.name}:${i.state}` : i.kind === "note" ? `(${i.title})` : `${i.kind}:${i.text}`));
const prompt = (text: string) => ({ hook_event_name: "UserPromptSubmit", prompt: text });
const pre = (id: string, name: string, input: object = {}) => ({ hook_event_name: "PreToolUse", tool_use_id: id, tool_name: name, tool_input: input });
const post = (id: string, name: string, input: object = {}, response: unknown = "") => ({ hook_event_name: "PostToolUse", tool_use_id: id, tool_name: name, tool_input: input, tool_response: response });
const says = (id: string, delta: string, index = 0, final = true) => ({ hook_event_name: "MessageDisplay", message_id: id, delta, index, final });
const ask = (name: string, input: object = {}) => ({ hook_event_name: "PermissionRequest", tool_name: name, tool_input: input });
const stop = { hook_event_name: "Stop" };

describe("a conversation from hooks", () => {
  it("follows a turn", () => {
    const t = play([[0, { hook_event_name: "SessionStart", source: "startup", cwd: "/w", model: "claude-opus-5-5" }], [1, prompt("fix it")], [1000, says("a", "Looking.")], [1100, pre("1", "Bash", { command: "ls" })], [1200, post("1", "Bash", { command: "ls" }, { stdout: "x\n" })], [3000, says("b", "Done.")], [3001, { ...stop, last_assistant_message: "Done." }]]);
    expect(line(t)).toEqual(["you:fix it", "reply:Looking.", "Bash:done", "reply:Done."]);
    expect([t.state, t.cwd, t.model]).toEqual(["ready", "/w", "claude-opus-5-5"]);
  });

  it("puts text that arrives late before the tool it introduced", () => {
    const b = { command: "ls" };
    expect(line(play([[0, prompt("p")], [1000, pre("1", "Bash", b)], [1001, ask("Bash", b), "q"], [1010, says("a", "I'll look.")]]))).toEqual(["you:p", "reply:I'll look.", "Bash:asked"]);
    expect(line(play([[0, prompt("p")], [1000, pre("1", "Read")], [1005, post("1", "Read")], [1010, says("a", "I'll look.")]]))).toEqual(["you:p", "reply:I'll look.", "Read:done"]);
    expect(line(play([[0, prompt("p")], [1000, pre("1", "Read")], [1005, post("1", "Read")], [2000, says("a", "Found it.")]]))).toEqual(["you:p", "Read:done", "reply:Found it."]);
  });

  it("joins a reply's parts whatever order they come in", () => {
    const t = play([[0, says("a", "one\n", 0, false)], [1, says("a", "three", 2)], [2, says("a", "two\n", 1, false)]]);
    expect((t.items[0] as Reply).text).toBe("one\ntwo\nthree");
  });

  it("takes the last reply from Stop when none was reported", () => {
    expect(line(play([[0, prompt("p")], [1, { ...stop, last_assistant_message: "Hello" }]]))).toEqual(["you:p", "reply:Hello"]);
  });

  it("shows what was typed at once, and only once", () => {
    let t = sent(empty, "hello ", 0);
    t = play([[5, prompt("hello")]], t);
    expect(line(t)).toEqual(["you:hello "]);
    // Typed while it was busy: it moves to where Claude Code got to it.
    t = sent(play([[6, pre("1", "Bash")]], t), "and this", 7);
    t = play([[8, says("a", "Still at it.")], [9, post("1", "Bash")], [900, stop], [901, prompt("and this")]], t);
    expect(line(t)).toEqual(["you:hello ", "reply:Still at it.", "Bash:done", "you:and this"]);
  });

  it("asks, and knows when it was answered", () => {
    const b = { command: "rm x" }, t = play([[0, prompt("p")], [1, pre("1", "Bash", b)], [2, ask("Bash", b), "q"]]);
    expect(t.asks.map((a) => a.id)).toEqual(["q"]);
    expect(line(drop(t, "q"))).toEqual(["you:p", "Bash:running"]);
    expect(line(drop(t, "q", "denied"))).toEqual(["you:p", "Bash:denied"]);
    expect(play([[3, post("1", "Bash", b)]], t).asks).toEqual([]); // on its own screen
    expect(next(t, { tab: "1", gone: "q" }, 3).asks).toEqual([]);
    expect(play([[3, { hook_event_name: "Interrupt", source: "user" }]], t)).toMatchObject({ asks: [], state: "ready" });
    expect(play([[3, post("2", "Read")]], t).asks.length).toBe(1);
  });

  it("says when the question is only on Claude Code's screen", () => {
    const n = { hook_event_name: "Notification", notification_type: "elicitation_dialog", message: "A server asks" };
    expect(play([[0, n]]).elsewhere).toBe("A server asks");
    expect(play([[0, ask("Bash"), "q"], [1, { ...n, notification_type: "permission_prompt" }]]).elsewhere).toBe("");
    expect(play([[0, { ...n, notification_type: "idle_prompt" }]]).elsewhere).toBe("");
  });

  it("stops what was running when the user interrupts", () => {
    const t = play([[0, prompt("p")], [1000, pre("1", "Bash")], [10_000, { hook_event_name: "Interrupt", source: "user" }]]);
    expect(line(t)[1]).toBe("Bash:stopped");
    expect((t.items[1] as Tool).ms).toBe(9000);
    expect(line(t)[2]).toMatch(/Interrupted by you at \d\d:\d\d/);
  });

  it("counts a helper's steps without showing them, but shows its questions", () => {
    const t = play([[0, pre("1", "Agent", { description: "look around" })], [1, { ...pre("2", "Read"), agent_id: "h" }], [2, { ...post("2", "Read"), agent_id: "h" }], [3, { ...ask("Bash"), agent_id: "h" }, "q"]]);
    expect(line(t)).toEqual(["Agent:running"]);
    expect(tell(t.items[0] as Tool)).toEqual({ did: "Helper working on", what: "look around", more: "1 step" });
    expect(t.asks.length).toBe(1);
  });

  it("explains errors, new and continued conversations", () => {
    expect(play([[0, { hook_event_name: "StopFailure", error: "rate_limit", last_assistant_message: "API Error" }]]).items[0]).toMatchObject({ tone: "bad", title: "You have reached a usage limit", text: "API Error" });
    expect(line(play([[0, { hook_event_name: "SessionStart", source: "clear" }], [1, { hook_event_name: "SessionStart", source: "resume" }]]))).toEqual(["(New conversation)", "(Continuing an earlier conversation)"]);
    expect(["clear", "prompt_input_exit"].map((reason) => play([[0, { hook_event_name: "SessionEnd", reason }]]).state)).toEqual(["ready", "ended"]);
  });

  it("ignores what it doesn't know", () => { expect(play([[0, { hook_event_name: "SomethingNew" }]]).items).toEqual([]); });
});

describe("tools in words", () => {
  const tool = (name: string, input: object, result?: unknown, state: Tool["state"] = "done") => ({ name, input, result, state, steps: 0, error: "" }) as unknown as Tool;
  const words = (x: Tool) => Object.values(tell(x, "/w")).filter(Boolean).join(" ");

  it("names what was done", () => {
    expect(words(tool("Bash", { command: "go test ./...\necho" }, {}, "running"))).toBe("Running go test ./... …");
    expect(words(tool("Edit", { file_path: "/w/a/b.go", old_string: "x\ny", new_string: "z" }))).toBe("Edited a/b.go +1 −2");
    expect(words(tool("Write", { file_path: "/w/n.txt", content: "a\nb\n" }))).toBe("Wrote n.txt +2");
    expect(words(tool("mcp__my_files__read_one", {}))).toBe("Used read one from my files");
    expect(words(tool("AskUserQuestion", { questions: [{ question: "Which?" }] }, { answers: { "Which?": "This" } }))).toBe("Asked Which? This");
  });

  it("shows an edit by its patch, or by what was replaced", () => {
    expect(diff(tool("Edit", {}, { structuredPatch: [{ newStart: 1, lines: [" a", "-b", "+c"] }, { newStart: 90, lines: ["+d"] }] }))).toEqual([" a", "-b", "+c", "@90", "+d"]);
    expect(diff(tool("MultiEdit", { edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "" }] }))).toEqual(["-a", "+b", "@", "-c"]);
    expect(diff(tool("Edit", { old_string: "a\nb\nc", new_string: "a\nx\nc\nd" }))).toEqual([" a", "-b", "+x", " c", "+d"]);
  });

  it("finds the text in any answer", () => {
    expect(output(tool("Bash", {}, { stdout: "out\n", stderr: "err\n" }))).toBe("out\n\nerr");
    expect(output(tool("mcp__a__b", {}, [{ type: "text", text: "hi" }, { type: "image" }]))).toBe("hi\n(image)");
    expect(output(tool("X", {}, { a: 1 }))).toBe('{\n  "a": 1\n}');
  });

  it("puts files read in a row on one line", () => {
    const t = play([[0, prompt("p")], [1, pre("1", "Read", { file_path: "/w/a" })], [2, post("1", "Read", { file_path: "/w/a" })], [3, pre("2", "Read", { file_path: "/w/b" })], [4, post("2", "Read", { file_path: "/w/b" })], [5, pre("3", "Grep", { pattern: "x" })], [6, post("3", "Grep", { pattern: "x" })], [7, pre("4", "Bash")]]);
    const r = rows(t.items);
    expect(r.length).toBe(3);
    expect("reads" in r[1] && tellReads(r[1].reads, "/w")).toBe("Read 2 files · searched for “x”");
  });
});

describe("what a closed tool holds", () => {
  const tool = (name: string, input: object, result: unknown = "", error = "") => hidden({ ...(play([[0, pre("1", name, input)]]).items[0] as Tool), result, error });
  it("is what it would show", () => {
    expect(tool("Bash", { command: "docker ps" }, { stdout: "\x1b[1mnginx\x1b[0m\n" })).toBe("nginx");
    expect(tool("Bash", { command: "a\nb" }, { stdout: "c" })).toBe("a\nb\nc");
    expect(tool("Edit", { old_string: "x\n", new_string: "y\n" })).toBe("x\ny");
    expect(tool("Edit", { old_string: "x", new_string: "y" }, "", "no such file")).toBe("no such file");
    expect(tool("TodoWrite", { todos: [{ content: "one", status: "done" }] })).toBe("one");
  });
});

describe("its own screen", () => {
  it("is known to show a dialog by its foot", () => {
    expect(["enter to confirm · esc to cancel", "Esc to cancel · Tab to amend", "? for shortcuts", "esc to interrupt · 2s", "accept edits on (shift+tab to cycle)"].map(dialogOn)).toEqual([true, true, false, false, false]);
  });
});

describe("questions", () => {
  const a = { id: "q", name: "Bash", input: { command: "touch /tmp/x" }, sub: false, suggestions: [{ type: "addDirectories", directories: ["/tmp"], destination: "session" }, { type: "setMode", mode: "bypassPermissions", destination: "session" }] };
  it("offers only suggestions it can put in words", () => {
    expect(choices(a).map((c) => c.label)).toEqual(["Yes", "Yes, and allow work in /tmp in this session", "No, and say what to do instead"]);
    expect(choices(a)[1].decision).toEqual({ behavior: "allow", updatedPermissions: [a.suggestions[0]] });
    expect(suggest({ type: "addRules", behavior: "allow", destination: "localSettings", rules: [{ toolName: "Bash", ruleContent: "npm run:*" }] })).toBe("always allow npm run … in this project");
    expect(suggest({ type: "addRules", behavior: "deny", rules: [{ toolName: "Bash" }] })).toBe("");
  });
  it("answers in the form Claude Code takes", () => {
    expect(refuse(" use tmp ")).toEqual({ behavior: "deny", message: "The user said no, and: use tmp" });
    expect(replies({ ...a, input: { questions: [1] } }, { "Which?": "This" })).toEqual({ behavior: "allow", updatedInput: { questions: [1], answers: { "Which?": "This" } } });
  });
  it("shortens model names", () => { expect(["claude-haiku-5-5", "claude-opus-4-20250514", "mine"].map(modelName)).toEqual(["haiku 5.5", "opus 4", "mine"]); });
});
