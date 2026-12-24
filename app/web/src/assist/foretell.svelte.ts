// What a command would do, in words, before anyone says yes to it. Go reads the command; nothing here decides anything.
import { ask } from "../control";
import type { Session } from "../session/session.svelte";
import type { Effect } from "./warning";

/** `folder` is where an agent works, when that isn't where the tab is. */
export function foretell(s: Session, command: string, folder = ""): Promise<Effect[]> {
  return ask<Effect[] | null>("assist-effect", { tab: s.tab, remote: s.remote || !!s.away || !!s.dialled || !!s.conn, conn: s.conn?.id ?? "", command, folder }).then((l) => l ?? []).catch(() => []);
}

/** How many rows it is about: psql answers, only reading, after a key press. */
export async function rowsOf(s: Session, command: string, query: string): Promise<number> {
  const said = s.database ? await s.countRows(query) : await ask<string>("assist-count", command);
  if (!/^\d+$/.test(said)) throw new Error("The database gave no number");
  return +said;
}

/** The dangerous question that is open, for Reid. */
export const gate: { text: string } = $state({ text: "" });
