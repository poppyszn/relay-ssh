// Which agents are on this Mac, and the models each can be asked for.
import { ask } from "../control";
import type { Helper } from "../settings.svelte";

export interface Place { path: string; old?: string }
export const here: { agents?: Partial<Record<Helper, Place>>; antigravity: [string, string][] } = $state({ agents: undefined, antigravity: [] });
export const usable = (h: Helper) => !!here.agents?.[h]?.path && !here.agents[h]!.old;

export async function look(again: boolean) {
  if (again) here.agents = undefined;
  const got = await ask<Partial<Record<Helper, Place>>>("assist-found", again).catch(() => ({}));
  here.agents = got;
  // It knows its own models, and asking for them uses none.
  if (usable("antigravity") && (again || !here.antigravity.length)) here.antigravity = await ask<[string, string][]>("assist-models").catch(() => []);
}

/** By the names Claude Code gives the newest of each. */
const claude: [string, string][] = [["fable", "Fable"], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]];
export const models = (h: Helper): [string, string][] => [["", "Default model"], ...(h === "claude" ? claude : here.antigravity)];
