// The assistant's conversation: what the agent prints becomes a list of items, and a tab becomes the text
// that goes with a message. No drawing and no state.
import type { Helper } from "../settings.svelte";

export interface You { kind: "you"; text: string; at: number }
export interface Reply { kind: "reply"; key: number; text: string; step?: number }
export interface Did { kind: "did"; key: number; title: string; note: string; state: "running" | "done" | "failed"; undo?: () => void; go?: () => void }
export interface Note { kind: "note"; title: string; text: string; bad?: boolean; again?: string; said?: string }
export type Item = You | Reply | Did | Note;

export interface Line { type?: string; subtype?: string; tools?: string[]; event?: any; is_error?: boolean; result?: any; parent_tool_use_id?: string | null;
  // Antigravity's
  conversation_id?: string; init?: { agent?: string }; step_update?: { step_index: number; state: string; step_type: string; text_delta?: string; tool_name?: string } }
export interface Event { chat: string; line?: Line; call?: { id: string; tool: string; input: Record<string, any> }; gone?: string; done?: { code: number; stopped: boolean; said: string } }

let keys = 0;
export const key = () => ++keys;

/** The items after one more printed line. */
export function next(items: Item[], l: Line): Item[] {
  if (l.type === "stream_event") {
    const e = l.event ?? {}, last = items.at(-1);
    if (e.type === "content_block_start" && e.content_block?.type === "text") return [...items, { kind: "reply", key: key(), text: e.content_block.text ?? "" }];
    if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && last?.kind === "reply") return [...items.slice(0, -1), { ...last, text: last.text + e.delta.text }];
  }
  if (l.type === "result" && l.is_error) return [...items, trouble(l.result ?? "")];
  const u = l.step_update, last = items.at(-1);
  if (l.event === "step_update" && u?.step_type === "agent_response" && u.text_delta) {
    if (last?.kind === "reply" && last.step === u.step_index) return [...items.slice(0, -1), { ...last, text: last.text + u.text_delta }];
    return [...items, { kind: "reply", key: key(), text: u.text_delta, step: u.step_index }];
  }
  if (l.event === "result" && /^(ERROR|INVALID)$/.test(l.result?.status)) return [...items, trouble(l.result.error ?? "", 0, "antigravity")];
  return items;
}

/** The last fenced command in a reply, ready to run as a fix. */
export function fixCommand(text: string): string | undefined {
  const re = /```(?:sh|bash|zsh|shell)?[ \t]*\r?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null, last: string | undefined;
  while ((m = re.exec(text))) { const body = m[1].trim(); if (body) last = body; }
  return last;
}

/** The agent's name for the conversation, in the line it begins with. */
export const begins = (l: Line) => (l.event === "init" ? l.conversation_id : undefined);

// These three come with Antigravity and reach nothing: there is no other server, and no task of its own.
const IDLE = ["list_resources", "read_resource", "manage_task"];
/** Tools besides Relay's. There must never be any: then the program didn't do what it was told. Claude Code lists
    what it has. Antigravity's list is the same whatever it was told, so there it is what it took on, and did. */
export function foreign(l: Line): string[] {
  if (l.type === "system" && l.subtype === "init") return (l.tools ?? []).filter((t) => !t.startsWith("mcp__relay__"));
  if (l.event === "init" && !l.init?.agent?.startsWith("relay-")) return ["everything"];
  const u = l.step_update;
  return l.event === "step_update" && u?.step_type === "tool" && u.state === "DONE" && u.tool_name && !u.tool_name.startsWith("mcp_relay_") && !IDLE.includes(u.tool_name) ? [u.tool_name] : [];
}

export function trouble(said: string, code = 0, agent: Helper = "claude"): Note {
  const who = { claude: "Claude Code", antigravity: "Antigravity" }[agent], runs = { claude: "claude", antigravity: "agy" }[agent];
  if (/\/login|not logged in|invalid api key|authentication|sign in to/i.test(said)) return { kind: "note", bad: true, title: `${who} isn't signed in.`, text: `Open a tab, run ${runs} and sign in there. Then send your message again.` };
  if (/limit|quota/i.test(said) && /reach|hit|exceed|exhaust/i.test(said)) return { kind: "note", bad: true, title: `${who} can't answer now.`, text: said };
  return { kind: "note", bad: true, title: code ? `Lost contact with ${who}.` : `${who} had a problem.`, text: code ? `It ended with code ${code}. Your terminal session isn't affected.` : said || "It didn't say what.", said: code ? said : "" };
}

// --- what is shared ---------------------------------------------------------------------------------------

export interface Shares { host: boolean; last: boolean; earlier: boolean }
export interface Seen { command: string; where: string; running: boolean; exitCode: number | null; seconds: number; text: string }
export interface OtherTab { index: number; current: boolean; name?: string; folder?: string; doing?: string }
export interface Tab { name: string; place: string; folder: string; doing: string; last?: Seen; earlier: Seen[]; tabs?: OtherTab[] }

const MOST = 24_000;
/** A long output keeps its start and, as that is where the news is, more of its end. */
export function clip(text: string, most = MOST): string {
  if (text.length <= most) return text;
  const head = text.slice(0, most / 4).replace(/[^\n]*$/, ""), tail = text.slice(-(most * 3) / 4).replace(/^[^\n]*\n/, "");
  return `${head}\n[… ${(text.length - head.length - tail.length).toLocaleString("en-GB")} characters left out …]\n${tail}`;
}

export function told(s: Seen, most = MOST): string {
  const how = s.running ? `still running after ${s.seconds} s` : [s.exitCode === null ? "" : `exit code ${s.exitCode}`, `${s.seconds} s`].filter(Boolean).join(", ");
  return `$ ${s.command}\n(${[s.where, how].filter(Boolean).join(" · ")})\n${clip(s.text, most) || "[no output]"}`;
}

/** What goes with a message. Something printed can't end the part that says it was printed. */
export function context(t: Tab, shares: Shares): string {
  const parts = shares.host ? [`Tab: ${t.name}, ${t.place}`, `Folder: ${t.folder}`, `Now: ${t.doing || "waiting at its prompt"}`] : ["The user doesn't share where this tab is."];
  if (t.tabs?.length && t.tabs.length > 1) {
    parts.push("", "Open tabs (pass the number or name as `tab` to run_command or read_session; without it, the current tab is used):");
    for (const x of t.tabs) parts.push(shares.host ? `- ${x.index}${x.current ? " (current)" : ""}: ${x.name ?? ""} · ${x.folder ?? ""}${x.doing ? ` · ${x.doing}` : ""}` : `- ${x.index}${x.current ? " (current)" : ""}`);
  }
  if (shares.earlier && t.earlier.length) parts.push("", "Earlier commands:", ...t.earlier.map((s) => told(s, 2500)));
  if (shares.last && t.last) parts.push("", "Newest command:", told(t.last));
  return `<tab>\n${parts.join("\n").replace(/<(?=\/?tab>)/g, "‹")}\n</tab>`;
}

/** "host, directory, last command and output" */
export function shared(s: Shares, about = ""): string {
  const all = [...(s.host ? ["host", "directory"] : []), ...(s.last ? [about ? `${about} and output` : "last command and output"] : []), ...(s.earlier ? ["earlier commands"] : [])];
  return all.join(", ") || "only your message";
}
