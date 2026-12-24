// What each agent ran, from what it reports itself: the hooks of Claude Code, the messages of an agent without a
// screen, and the sidebar's own questions. It is kept in memory only and is gone when Relay quits. What only looks
// (reading a file, searching) is left out unless it was asked about.
import type { Effect } from "../assist/warning";
import { reads, tell, type Hook, type Talk, type Tool } from "./talk";

export interface Entry {
  id: number; run: number; at: number;
  key: string; // the agent's own name for it
  ask: string; // the open question's
  kind: "command" | "edit" | "other";
  what: string; more: string; // "+2 −1", or why it failed
  where: string; // where that isn't where the run is
  helper: boolean; // one of the agent's helpers did it
  how: "" /* it didn't ask */ | "asked" | "approved" | "refused";
  state: "running" | "done" | "failed" | "stopped" | "refused" | "started" /* goes on in the background */;
  says: Effect[]; // what Relay said it would do
  match: string; // finds it again where there is no key
}
const MOST = 1000, LONG = 4000;
let ids = 0;

const silent = /^(AskUserQuestion|ExitPlanMode|EnterPlanMode|TodoWrite|Task|Agent|Skill|ToolSearch|TaskOutput|BashOutput)$/;
const kindOf = (name: string): Entry["kind"] => (name === "Bash" ? "command" : /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name) ? "edit" : "other");
type Does = Pick<Tool, "name" | "input" | "result">;
function words(x: Does, cwd: string, over = false): { what: string; more: string } {
  if (x.name === "Bash") return { what: String(x.input.command ?? "").trim().slice(0, LONG), more: "" };
  const t = tell({ ...x, state: over ? "done" : "asked", steps: 0 }, cwd);
  return { what: `${t.did} ${t.what}`.trim().slice(0, LONG), more: t.more };
}
const matchOf = (name: string, input: unknown) => `${name} ${JSON.stringify(input) ?? ""}`;
const first = (s: string) => s.trim().split("\n")[0].slice(0, 200);

export const blank = (run: number, at: number, more: Partial<Entry>): Entry => ({ id: ++ids, run, at, key: "", ask: "", kind: "other", what: "", more: "", where: "", helper: false, how: "", state: "running", says: [], match: "", ...more });
export const add = (l: Entry[], e: Entry) => [...l, e].slice(-MOST);
export const put = (l: Entry[], e: Entry | undefined, more: Partial<Entry>) => (e ? l.map((x) => (x === e ? { ...x, ...more } : x)) : l);
const over = { ask: "", match: "" };

/** One event from Claude Code's hooks. `id` names the question, if it is one. */
export function heard(l: Entry[], e: Hook, id: string, run: number, at: number, home: string): Entry[] {
  const name = e.tool_name ?? "", input = e.tool_input ?? {}, helper = !!e.agent_id, cwd = e.cwd ?? home, same = matchOf(name, input);
  const mine = (f: (x: Entry) => boolean) => l.findLast((x) => x.run === run && f(x));
  const fresh = () => blank(run, at, { key: e.tool_use_id ?? "", kind: kindOf(name), ...words({ name, input }, cwd), where: cwd === home ? "" : cwd, helper, match: same });
  switch (e.hook_event_name) {
    case "PreToolUse": return silent.test(name) || reads(name) ? l : add(l, fresh());
    case "PermissionRequest": {
      if (silent.test(name)) return l;
      const x = mine((x) => x.state === "running" && !x.how && x.match === same);
      return x ? put(l, x, { how: "asked", ask: id }) : add(l, { ...fresh(), how: "asked", ask: id });
    }
    case "PostToolUse": case "PostToolUseFailure": {
      const x = (e.tool_use_id && mine((x) => x.key === e.tool_use_id)) || mine((x) => x.state === "running" && x.match === same);
      if (!x || x.how === "refused") return l;
      const failed = e.hook_event_name === "PostToolUseFailure", said = failed ? { more: first(String(e.error ?? "")) } : x.kind === "edit" ? words({ name, input, result: e.tool_response }, cwd, true) : {};
      return put(l, x, { ...over, ...said, how: x.how === "asked" ? "approved" : x.how, state: e.is_interrupt ? "stopped" : failed ? "failed" : input.run_in_background ? "started" : "done" });
    }
    case "Stop": case "StopFailure": case "Interrupt": return helper ? l : settle(l, run, false);
    case "SessionEnd": return settle(l, run, true);
  }
  return l;
}

/** Nothing of a run goes on. A helper can work past the end of a turn. */
export const settle = (l: Entry[], run: number, helpers: boolean) =>
  l.some((x) => x.run === run && x.state === "running") ? l.map((x) => (x.run === run && x.state === "running" && (helpers || !x.helper) ? { ...x, ...over, state: "stopped" as const } : x)) : l;

/** The user answered in Relay. */
export const answered = (l: Entry[], run: number, ask: string, yes: boolean) =>
  put(l, l.findLast((x) => x.run === run && !!ask && x.ask === ask), yes ? { ask: "", how: "approved" } : { ...over, how: "refused", state: "refused" });

/** The same from a conversation that changed, for an agent without a screen. */
export function followed(l: Entry[], was: Talk, now: Talk, run: number, at: number): Entry[] {
  if (was.items === now.items) return l;
  const before = new Set(was.items);
  for (const x of now.items) {
    if (x.kind !== "tool" || before.has(x)) continue;
    const key = x.id || String(x.key);
    let e = l.findLast((y) => y.run === run && y.key === key);
    if (!e) {
      if (silent.test(x.name) || x.state !== "asked" && (reads(x.name) || x.name === "Step")) continue;
      l = add(l, e = blank(run, at, { key }));
    }
    const how = x.state === "asked" ? "asked" : e.how !== "asked" ? e.how : x.state === "denied" ? "refused" : x.state === "stopped" ? "asked" : "approved";
    const state = x.state === "asked" ? "running" : x.state === "denied" ? "refused" : x.state;
    l = put(l, e, { kind: kindOf(x.name), ...words(x, now.cwd, state === "done"), ...(state === "failed" ? { more: first(x.error) } : {}), how, state, ask: x.state === "asked" ? now.asks.find((a) => a.tool === x.id)?.id ?? "" : "" });
  }
  return l;
}

/** Who said yes, and what came of it. */
export function outcome(e: Entry): { how: string; state: string; bad: boolean } {
  const how = { "": "didn't ask", asked: e.state === "running" ? "waits for you" : "not answered", approved: "you said yes", refused: "you said no" }[e.how];
  const state = { running: e.how === "asked" ? "" : "running", done: "", failed: "failed", stopped: e.how === "asked" ? "" : "stopped", refused: "", started: "in the background" }[e.state];
  return { how, state, bad: e.state === "failed" };
}
export const onlyReads = (e: Entry) => e.kind === "command" && e.says.length > 0 && e.says.every((s) => s.text === "Only reads");
/** What a run came to: "12 commands · 3 files · 1 refused". */
export function sum(l: Entry[]): string {
  const n = (k: number, one: string, many = `${one}s`) => (k ? `${k} ${k === 1 ? one : many}` : "");
  const ran = l.filter((e) => e.state !== "refused");
  return [n(ran.filter((e) => e.kind === "command").length, "command"), n(new Set(ran.filter((e) => e.kind === "edit").map((e) => e.what.replace(/^\w+ /, ""))).size, "file"), n(ran.filter((e) => e.kind === "other").length, "other step"),
    n(l.filter((e) => e.state === "refused").length, "refused", "refused"), n(l.filter((e) => e.state === "failed").length, "failed", "failed")].filter(Boolean).join(" · ");
}
