// Puts a view in the place of a finished command's original text, and takes it away again.
import { flushSync, mount, unmount } from "svelte";
import type { Rec } from "../session/recorder";
import { settings } from "../settings.svelte";
import type { Talk } from "../agent/talk";
import TalkView from "../agent/TalkView.svelte";
import { detect, program, type ViewKind } from "./detect";
import { outline, parse } from "./json";
import type { LiveLog } from "./live.svelte";
import { Log } from "./log";
import LogView from "./LogView.svelte";
import { markdown } from "./markdown";
import MarkdownView from "./MarkdownView.svelte";
import OutlineView from "./OutlineView.svelte";
import type { Frame } from "./Rows.svelte";
import { drive, Source, type Work } from "./source";
import { fade } from "../motion";
import { table } from "./table";
import TableView from "./TableView.svelte";
import { extensionTable, type ReadyAction } from "../actions/extension";
import { parseTerraform } from "./terraform";
import PlanMap from "./PlanMap.svelte";
import { parseRead, type ScreenMotion } from "./read/read";
import ReadView from "./ReadView.svelte";
import TerraformView from "./TerraformView.svelte";
import TreeView from "./TreeView.svelte";


interface Part { search(): void; lines(from: number, to: number): string; size(): number }
export class Shown {
  el: HTMLElement;
  part: Part;
  constructor(public kind: ViewKind, component: any, props: object, public live?: LiveLog) {
    this.el = document.createElement("div");
    this.el.className = "view";
    this.part = mount(component, { target: this.el, props }) as Part;
    queueMicrotask(() => fade(this.el)); // once it is in the page
  }
  remove() { this.el.remove(); void unmount(this.part); }
}

/** What Relay thinks of an output, and whether it shows it that way. */
export interface Guess { kind: ViewKind; sure: boolean; failed?: boolean }

const motionOf = (r: Rec): ScreenMotion => ({ rewrites: r.rewrites, duration: r.duration, lines: r.lines });

export function guess(r: Rec): Guess | undefined {
  if (settings.views === "never" || r.kind !== "command" || !r.lines) return;
  const g = detect(r.command, r.pieces[0].text.split("\n"), r.dropped, r.exitCode ?? 0, motionOf(r));
  if (!g || settings.hidden[g.kind]) return;
  const ask = settings.views === "offer" || settings.original[program(r.command)] || r.pieces.reduce((n, p) => n + p.text.length, 0) > settings.viewMax * 1e6;
  return ask ? { ...g, sure: false } : g;
}

function* build(kind: ViewKind, source: Source, command: string, exitCode = 0, prevLines?: string[], motion?: ScreenMotion, act?: (a: ReadyAction) => void): Work<[any, object] | undefined> {
  if (kind === "table") { const t = extensionTable(command, source.lines) ?? (yield* table(source.lines)); return t && [TableView, { table: t, source, command, act }]; }
  if (kind === "log") { const l = yield* new Log().read(source.lines); return l.entries.length ? [LogView, { log: l, source }] : undefined; }
  if (kind === "json") { const t = yield* parse(source.lines.join("\n")); return t && t.size > 1 ? [TreeView, { tree: t }] : undefined; }
  if (kind === "markdown") { const d = markdown(source.lines); return d && [MarkdownView, { doc: d, source: source.lines }]; }
  // A plan with resources is shown as a map; "Terraform list" is the same plan as one list. Outputs are always a list.
  if (kind === "terraform") { const d = yield* parseTerraform(source.lines, command); return d && (d.kind === "plan" && d.resources.length ? [PlanMap, { plan: d, source }] : [TerraformView, { data: d, source }]); }
  if (kind === "plan") { const d = yield* parseTerraform(source.lines, command); return d?.kind === "plan" && d.resources.length ? [TerraformView, { data: d, source }] : undefined; }
  if (kind === "read") { const d = yield* parseRead(source.lines, command, exitCode, prevLines, motion); return d && [ReadView, { doc: d, source }]; }
  const o = yield* outline(source.lines);
  return o && [OutlineView, { outline: o }];
}

/** A log while its command is still running. */
export const showLive = (live: LiveLog, frame: Frame, leave: () => void) => new Shown("log", LogView, { live, filter: live.filter, frame, leave }, live);

/** Short output is ready before this returns, so the original never flashes up first. */
export function show(r: Rec, kind: ViewKind, frame: Frame, leave: () => void, done: (s: Shown | undefined) => void, stopped: () => boolean, filter = "", prevLines?: string[], act?: (a: ReadyAction) => void) {
  drive(build(kind, new Source(r.pieces), r.command, r.exitCode ?? 0, prevLines, motionOf(r), act), (b) => done(b && new Shown(kind, b[0], { ...b[1], ...(kind === "log" && { filter }), frame, leave })), stopped);
}

/** A conversation with Claude Code that has ended. */
export const showTalk = (talk: Talk, frame: Frame) => new Shown("agent", TalkView, { talk, frame });
export { flushSync };
