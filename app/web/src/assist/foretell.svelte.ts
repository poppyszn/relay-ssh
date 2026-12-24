// What a command would do, in words, before anyone says yes to it. Go reads the command; nothing here decides anything.
import { ask } from "../control";
import type { Session } from "../session/session.svelte";
import type { Effect } from "./warning";

/** `folder` is where an agent works, when that isn't where the tab is. */
export function foretell(s: Session, command: string, folder = ""): Promise<Effect[]> {
  return ask<Effect[] | null>("assist-effect", { tab: s.tab, remote: s.remote || !!s.away || !!s.dialled || !!s.conn, command, folder }).then((l) => l ?? []).catch(() => []);
}

/** The dangerous question that is open, for Reid. */
export const gate: { text: string } = $state({ text: "" });
