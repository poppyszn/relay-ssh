import { expect, test } from "vitest";
import { agentOf, agents, mark } from "./agents";

test("an agent is known by the program a command starts", () => {
  expect(agentOf("claude")).toBe("claude");
  expect(agentOf("/opt/homebrew/bin/codex --full-auto 'fix it'")).toBe("codex");
  expect(agentOf("DEBUG=1 gemini -m pro")).toBe("gemini");
  expect(agentOf("agy --mode plan")).toBe("antigravity");
  expect(agentOf("cd shop && codex")).toBe("codex");
  expect(agentOf('claude "fix a; then b"')).toBe("claude");
  for (const other of ["", "git commit -m claude", "claude-squad", "cat codex"]) expect(agentOf(other), other).toBeUndefined();
});

test("every mark is only a drawing", () => {
  for (const id of Object.keys(agents) as (keyof typeof agents)[]) expect(mark(id), id).toMatch(/^<svg [^<>]*>(<path [^<>]*\/>)+<\/svg>$/);
});
