<script lang="ts">
  // What the command in a question will do. It follows the command while it is edited.
  import type { Session } from "../session/session.svelte";
  import { foretell, gate } from "./foretell.svelte";
  import { warning, type Effect } from "./warning";
  let { session: s, command, folder = "", production = false }: { session: Session; command: string; folder?: string; production?: boolean } = $props();

  let all: Effect[] = $state.raw([]), first = true;
  $effect(() => {
    const now = command, dir = folder;
    let gone = false;
    const timer = setTimeout(() => void foretell(s, now, dir).then((l) => { if (!gone) all = l; }), first ? 0 : 200);
    first = false;
    return () => { gone = true; clearTimeout(timer); };
  });
  $effect(() => {
    const text = warning(all, production);
    if (!text) return;
    gate.text = text;
    return () => { if (gate.text === text) gate.text = ""; };
  });
</script>

<ul aria-label="What it will do" aria-live="polite">
  {#each all as e, i (i)}<li class:danger={e.danger} class:unknown={e.unknown}>{e.text}</li>{/each}
</ul>

<style>
  /* One line is kept free, so the buttons don't move when the answer comes. */
  ul { margin: 0; padding: 0; list-style: none; min-height: calc(20px * var(--k)); color: var(--text); font: 500 calc(14px * var(--k)) / calc(20px * var(--k)) var(--ui); overflow-wrap: anywhere; }
  .danger { color: var(--err); } .unknown { color: var(--warn); }
</style>
