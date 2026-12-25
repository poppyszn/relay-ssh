// How saved connections are listed, searched and named. No drawing and no state.
import type { Connection } from "./session/session.svelte";
import { program } from "./views/detect";

export const kinds: Record<string, string> = { ssh: "SSH", ssm: "AWS SSM", postgres: "Postgres", tunnel: "Tunnel", command: "Command", rdp: "Remote Desktop" };

export interface Group { name: string; folder: string; list: Connection[]; folded: boolean }

/** By folder, the ones without a folder first. Searching looks everywhere and opens every folder. */
export function groups(all: Connection[], text: string, folded: Record<string, boolean>): Group[] {
  const q = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter((c) => { const s = `${c.name} ${c.folder} ${kinds[c.protocol] ?? ""} ${c.host} ${c.user} ${c.run}`.toLowerCase(); return q.every((w) => s.includes(w)); });
  const by = new Map<string, Connection[]>();
  for (const c of hits) by.set(c.folder, [...(by.get(c.folder) ?? []), c]);
  return [...by].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([folder, list]) => ({ folder, name: folder || "No folder", list: list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), folded: !q.length && !!folded[folder] }));
}

/** The programs a connection needs, besides ssh, which every Mac has. */
export function needs(c: Pick<Connection, "protocol" | "command" | "instance">): string[] {
  if (c.protocol === "postgres") return ["psql"];
  if (c.protocol === "ssm" || c.protocol === "tunnel" && c.instance) return ["aws", "session-manager-plugin"];
  const p = c.command && c.protocol !== "ssh" ? program(c.command) : "";
  return /^[\w.+-]+$/.test(p) && !c.command.includes(`/${p}`) ? [p] : []; // one given with its folder isn't looked for
}

/** A profile in ~/.aws/config. `keyless` is the one that doesn't say where its keys are, if any. */
export interface AwsProfile { name: string; keyless: string; mfa: boolean }
/** The setting that makes aws ask aws-vault. aws reads it without a terminal, so a code is asked for in a window. */
export const vaultLine = (p: AwsProfile) =>
  `credential_process = aws-vault ${p.mfa ? "--prompt=osascript " : ""}export --format=json ${/^[\w.@+-]+$/.test(p.keyless) ? p.keyless : `"${p.keyless.replace(/["\\]/g, "\\$&")}"`}`;

/** What a port usually is, for each kind. */
export const ports: Record<string, number> = { ssh: 22, postgres: 5432, tunnel: 5433 };

export const blank = (protocol = "ssh"): Connection => ({
  id: "", name: "", alias: "", run: "", folder: "", protocol, host: "", user: "", port: ports[protocol] ?? 0, auth: "agent", key: "", jump: "", forwardAgent: false, tunnels: [],
  instance: "", region: "", awsProfile: "", command: "", target: "", database: "", writes: false, blocks: "", production: false, approvals: "", restored: "",
});

/** A key Relay has a copy of, and the names of the connections that sign in with it. */
export interface KeptKey { key: string; used: string[] }
