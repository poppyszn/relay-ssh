import { expect, test } from "vitest";
import { answered, followed, heard, outcome, sum, type Entry } from "./ledger";
import { empty, type Hook, type Talk } from "./talk";

const hook = (l: Entry[], hook_event_name: string, more: Partial<Hook> = {}, id = "") => heard(l, { hook_event_name, cwd: "/w", ...more }, id, 1, 5, "/w");
const bash = (command: string, tool_use_id = command) => ({ tool_name: "Bash", tool_input: { command }, tool_use_id });
const brief = (l: Entry[]) => l.map((e) => [e.what, outcome(e).how, outcome(e).state, e.more]);

test("what Claude Code ran, who said yes and what came of it", () => {
  let l: Entry[] = [];
  l = hook(l, "PreToolUse", { tool_name: "Read", tool_input: { file_path: "/w/a" } });
  l = hook(l, "PreToolUse", bash("ls")); l = hook(l, "PostToolUse", bash("ls"));
  l = hook(l, "PreToolUse", bash("rm x")); l = hook(l, "PermissionRequest", bash("rm x", ""), "q1");
  expect(outcome(l[1]).how).toBe("waits for you");
  l = answered(l, 1, "q1", true); l = hook(l, "PostToolUseFailure", { ...bash("rm x"), error: "Exit code 1\nno such file" });
  l = hook(l, "PreToolUse", bash("rm y")); l = hook(l, "PermissionRequest", bash("rm y", ""), "q2"); l = answered(l, 1, "q2", false);
  l = hook(l, "PostToolUseFailure", bash("rm y"));
  const edit = { tool_name: "Edit", tool_input: { file_path: "/w/a.go", old_string: "1", new_string: "2" }, tool_use_id: "e" };
  l = hook(l, "PreToolUse", edit); l = hook(l, "PostToolUse", edit);
  l = hook(l, "PreToolUse", bash("sleep 9")); l = hook(l, "Interrupt");
  expect(brief(l)).toEqual([["ls", "didn't ask", "", ""], ["rm x", "you said yes", "failed", "Exit code 1"], ["rm y", "you said no", "", ""], ["Edited a.go", "didn't ask", "", "+1 −1"], ["sleep 9", "didn't ask", "stopped", ""]]);
  expect(sum(l)).toBe("3 commands · 1 file · 1 refused · 1 failed");
});

test("answered on its own screen, a helper that works on, and a question nobody answered", () => {
  let l = hook([], "PreToolUse", bash("make")); l = hook(l, "PermissionRequest", bash("make", ""), "q"); l = hook(l, "PostToolUse", bash("make"));
  l = hook(l, "PreToolUse", { ...bash("go test"), agent_id: "h" }); l = hook(l, "Stop");
  expect(brief(l).map((x) => x.slice(1, 3))).toEqual([["you said yes", ""], ["didn't ask", "running"]]);
  l = hook(l, "PermissionRequest", { ...bash("rm z", ""), agent_id: "h" }, "q3"); l = hook(l, "SessionEnd");
  expect(brief(l).map((x) => x.slice(1, 3))).toEqual([["you said yes", ""], ["didn't ask", "stopped"], ["not answered", ""]]);
});

test("the same from an agent without a screen", () => {
  const tool = (state: string, input = { command: "ls" }) => ({ kind: "tool", key: 0, id: "c1", name: "Bash", input, state, at: 0, ended: 0, ms: 0, error: "", steps: 0 });
  const talk = (...items: unknown[]) => ({ ...empty, items, asks: [{ id: "acp-1", tool: "c1" }] }) as unknown as Talk;
  const a = talk(tool("running", { command: "" })), b = talk(tool("asked")), c = talk(tool("running")), d = talk(tool("done"));
  let l = followed([], empty, a, 1, 0); l = followed(l, a, b, 1, 0);
  expect([l.length, l[0].ask, outcome(l[0]).how]).toEqual([1, "acp-1", "waits for you"]);
  l = followed(l, b, c, 1, 0); l = followed(l, c, d, 1, 0);
  expect(brief(l)).toEqual([["ls", "you said yes", "", ""]]);
  expect(brief(followed(followed([], empty, b, 1, 0), b, talk(tool("denied")), 1, 0))).toEqual([["ls", "you said no", "", ""]]);
});
