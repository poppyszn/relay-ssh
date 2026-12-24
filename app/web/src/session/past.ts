// A tab whose terminal kept running without the page is drawn again from what the terminal printed. What the bytes
// don't say, Relay leaves as notes at the place where it happened, and reads here when they come back.
import type { AgentId } from "../agent/agents";
import { read, rename, type Node } from "../panes";
import type { Recorder, Place } from "./recorder";

export interface Note {
  cut?: string; agreed?: boolean; // Relay typed the line that turns blocks on, for this host
  authed?: boolean; // the login was over, where nothing printed says so
  plain?: boolean; // blocks were declined
  clear?: boolean;
  by?: AgentId; command?: string; // an agent ran this command
  at?: Place & { full?: boolean; authed?: boolean; agreed?: boolean; plain?: boolean };
}

/** What a tab is, in words that outlive the page. */
export interface Tab { id?: string; kind: "local" | "saved" | "signin" | "host"; conn?: string; host?: string; cwd?: string; title?: string }

const tab = (t: any): t is Tab => !!t && ["local", "saved", "signin", "host"].includes(t.kind) && [t.id, t.conn, t.host, t.cwd, t.title].every((v) => v === undefined || typeof v === "string");

/** The tabs to open: those of last time in their order, then any that run and that nobody wrote down. `splits` has their places. */
export function tabsFrom(kept: { id: string; tab: unknown }[], layout: unknown): { tabs: (Tab & { live: boolean })[]; active: number; splits: Node[] } {
  const l = (layout ?? {}) as { tabs?: unknown[]; active?: unknown; splits?: unknown }, run = new Map(kept.map((k) => [k.id, k.tab]));
  const old = (Array.isArray(l.tabs) ? l.tabs.slice(0, 100) : []).flatMap((t, was) => (tab(t) ? [{ t: { ...t, live: !!t.id && run.delete(t.id) }, was }] : [])).filter(({ t }) => t.live || t.kind !== "signin");
  const place = new Map(old.map((o, i) => [o.was, i])), tabs: (Tab & { live: boolean })[] = old.map((o) => o.t);
  for (const [id, t] of run) tabs.push({ ...(tab(t) ? t : { kind: "local" as const }), id, live: true });
  return { tabs, active: place.get(l.active as number) ?? 0, splits: read(l.splits).map((n) => rename(n, (i) => place.get(i))).filter((n) => typeof n === "object") };
}

/** Finds the command a note about an agent means. */
export const meant = (recorder: Recorder, recs: { command: string }[], command: string) =>
  recorder.running && recorder.cur?.command === command ? recorder.cur : recs.findLast((r) => r.command === command);
