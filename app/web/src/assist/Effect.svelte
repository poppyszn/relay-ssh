<script lang="ts">
  // What the command in a question will do. It follows the command while it is edited.
  import type { Session } from "../session/session.svelte";
  import { foretell, gate, rowsOf } from "./foretell.svelte";
  import { ledger } from "../agent/ledger.svelte";
  import { counted, warning, type Effect } from "./warning";
  let { session: s, command, folder = "", production = false }: { session: Session; command: string; folder?: string; production?: boolean } = $props();

  let all: Effect[] = $state.raw([]), first = true;
  $effect(() => {
    const now = command, dir = folder;
    let gone = false;
    const timer = setTimeout(() => void foretell(s, now, dir).then((l) => { if (!gone) all = l; }), first ? 0 : 200);
    first = false;
    return () => { gone = true; clearTimeout(timer); };
  });
  // Counting reads the database, so it waits for a key too.
  const open = $derived(all.find((e) => e.count));
  let counting = $state(false), failed = $state(""), box: HTMLElement;
  $effect(() => { void command; failed = ""; });
  async function count() {
    const e = open, now = command;
    if (!e || counting) return;
    counting = true; failed = "";
    try { const n = await rowsOf(s, now, e.count!); if (now === command) { all = all.map((x) => (x === e ? counted(x, n) : x)); ledger.said(now, all); } }
    catch (err) { failed = (err as Error).message; }
    counting = false;
  }
  function onkeydown(e: KeyboardEvent) {
    if (!open || e.key.toLowerCase() !== "c" || e.metaKey || e.ctrlKey || e.altKey || e.repeat || (e.target as Element).closest("textarea, input")) return;
    if (!box.closest('[role="alertdialog"], [role="dialog"]')?.contains(e.target as Node)) return;
    e.preventDefault(); e.stopPropagation();
    void count();
  }
  $effect(() => {
    const text = warning(all, production);
    if (!text) return;
    gate.text = text;
    return () => { if (gate.text === text) gate.text = ""; };
  });
</script>

<svelte:window onkeydowncapture={onkeydown} />
<div bind:this={box}>
<ul aria-label="What it will do" aria-live="polite">
  {#each all as e, i (i)}<li class:danger={e.danger} class:unknown={e.unknown}>{e.text}</li>{/each}
</ul>
{#if open || counting}<button class="ui" disabled={counting} onclick={count}>{counting ? "Counting…" : "Count the rows"}{#if !counting}&nbsp;<kbd>C</kbd>{/if}</button>{/if}
{#if failed}<p class="ui" role="status">They couldn't be counted: {failed}</p>{/if}
</div>

<style>
  /* One line is kept free, so the buttons don't move when the answer comes. */
  ul { margin: 0; padding: 0; list-style: none; min-height: calc(20px * var(--k)); color: var(--text); font: 500 calc(14px * var(--k)) / calc(20px * var(--k)) var(--ui); overflow-wrap: anywhere; }
  button:not(:disabled):hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; } p { margin: 0; overflow-wrap: anywhere; }
  .danger { color: var(--err); } .unknown { color: var(--warn); }
</style>
