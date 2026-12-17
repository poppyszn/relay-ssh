// The assistant's conversation: what Claude Code prints becomes a list of items, and a tab becomes the text
// that goes with a message. No drawing and no state.
export interface You { kind: "you"; text: string; at: number }
export interface Reply { kind: "reply"; key: number; text: string }
export interface Did { kind: "did"; key: number; title: string; note: string; state: "running" | "done" | "failed"; undo?: () => void; go?: () => void }
export interface Note { kind: "note"; title: string; text: string; bad?: boolean; again?: string; said?: string }
export type Item = You | Reply | Did | Note;

export interface Line { type?: string; subtype?: string; tools?: string[]; event?: any; is_error?: boolean; result?: string; parent_tool_use_id?: string | null }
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
  return items;
}

/** Tools besides Relay's. There must never be any: then the program didn't do what it was told. */
export const foreign = (l: Line) => (l.type === "system" && l.subtype === "init" ? (l.tools ?? []).filter((t) => !t.startsWith("mcp__relay__")) : []);

export function trouble(said: string, code = 0): Note {
  if (/\/login|not logged in|invalid api key|authentication/i.test(said)) return { kind: "note", bad: true, title: "Claude Code isn't signed in.", text: "Open a tab, run claude and sign in there. Then send your message again." };
  if (/limit/i.test(said) && /reach|hit|exceed/i.test(said)) return { kind: "note", bad: true, title: "Claude Code can't answer now.", text: said };
  return { kind: "note", bad: true, title: code ? "Lost contact with Claude Code." : "Claude Code had a problem.", text: code ? `It ended with code ${code}. Your terminal session isn't affected.` : said || "It didn't say what.", said: code ? said : "" };
}

// --- what is shared ---------------------------------------------------------------------------------------

export interface Shares { host: boolean; last: boolean; earlier: boolean }
export interface Seen { command: string; where: string; running: boolean; exitCode: number | null; seconds: number; text: string }
export interface Tab { name: string; place: string; folder: string; doing: string; last?: Seen; earlier: Seen[] }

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
  if (shares.earlier && t.earlier.length) parts.push("", "Earlier commands:", ...t.earlier.map((s) => told(s, 2500)));
  if (shares.last && t.last) parts.push("", "Newest command:", told(t.last));
  return `<tab>\n${parts.join("\n").replace(/<(?=\/?tab>)/g, "‹")}\n</tab>`;
}

/** "host, directory, last command and output" */
export function shared(s: Shares, about = ""): string {
  const all = [...(s.host ? ["host", "directory"] : []), ...(s.last ? [about ? `${about} and output` : "last command and output"] : []), ...(s.earlier ? ["earlier commands"] : [])];
  return all.join(", ") || "only your message";
}
