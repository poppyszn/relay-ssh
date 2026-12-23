// A tab whose terminal kept running without the page is drawn again from what the terminal printed. What the bytes
// don't say, Relay leaves as notes at the place where it happened, and reads here when they come back.
import type { AgentId } from "../agent/agents";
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
export interface Tab { id?: string; kind: "local" | "saved" | "signin" | "host"; conn?: string; host?: string; cwd?: string }

const tab = (t: any): t is Tab => !!t && ["local", "saved", "signin", "host"].includes(t.kind) && [t.id, t.conn, t.host, t.cwd].every((v) => v === undefined || typeof v === "string");

/** The tabs to open: those of last time in their order, then any that run and that nobody wrote down. */
export function tabsFrom(kept: { id: string; tab: unknown }[], layout: unknown): { tabs: (Tab & { live: boolean })[]; active: number } {
  const l = (layout ?? {}) as { tabs?: unknown[]; active?: unknown }, run = new Map(kept.map((k) => [k.id, k.tab]));
  const old = Array.isArray(l.tabs) ? l.tabs.filter(tab).slice(0, 100) : [], front = typeof l.active === "number" ? old[l.active] : undefined;
  const tabs = old.map((t) => ({ ...t, live: !!t.id && run.delete(t.id) })).filter((t) => t.live || t.kind !== "signin");
  const at = tabs.findIndex((t) => front && t.id === front.id && t.kind === front.kind && t.conn === front.conn && t.host === front.host && t.cwd === front.cwd);
  for (const [id, t] of run) tabs.push({ ...(tab(t) ? t : { kind: "local" as const }), id, live: true });
  return { tabs, active: Math.max(0, at) };
}

/** Finds the command a note about an agent means. */
export const meant = (recorder: Recorder, recs: { command: string }[], command: string) =>
  recorder.running && recorder.cur?.command === command ? recorder.cur : recs.findLast((r) => r.command === command);
