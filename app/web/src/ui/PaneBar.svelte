<script lang="ts">
  // The line above each pane of a split tab: whose it is, what it does, and which one has the keyboard.
  import Mark from "../agent/Mark.svelte";
  import { agentIn, app, label } from "../app.svelte";
  import { keysOf } from "../shortcuts.svelte";
  import type { Session } from "../session/session.svelte";
  import { grab } from "./drag.svelte";
  import Name from "./Name.svelte";
  let { session: s, active }: { session: Session; active: boolean } = $props();
  const l = $derived(label(s, true)), agent = $derived(agentIn(s));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="bar-of-pane" class:active onpointerdown={(e) => grab(e, s, false)} ondblclick={(e) => { if (!(e.target as Element).closest(".x")) app.renaming = s; }}>
  {#if agent}<Mark of={agent} />{/if}
  {#if app.renaming === s}<Name session={s} />{:else}<span class="name" title={s.remote ? s.heading : s.cwd}>{l.name}</span>{/if}
  {#if l.state}<span class:bad={l.bad}>· {l.state}</span>{/if}
  <button class="x" aria-label={`Close the pane ${l.name}`} title={`Close pane ${keysOf("close-tab")}`} onclick={() => app.close(s)}><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg></button>
</div>

<style>
  .bar-of-pane { flex: none; height: 28px; display: flex; align-items: center; gap: 4px; padding: 0 8px 0 24px; font: 400 12px/18px var(--ui); color: var(--muted); white-space: nowrap; user-select: none; -webkit-user-select: none; cursor: default; box-shadow: inset 0 1px var(--line); }
  .active { box-shadow: inset 0 2px var(--accent); }
  .name { overflow: hidden; text-overflow: ellipsis; } .active .name { color: var(--text); }
  .bad { color: var(--err); }
  .x { margin-left: auto; width: 20px; height: 20px; flex: none; display: grid; place-items: center; border-radius: 4px; color: var(--muted); opacity: 0; transition: opacity 0.12s; }
  .bar-of-pane:hover .x, .x:focus-visible { opacity: 1; } .x:hover { background: var(--l2); color: var(--text); }
  .x svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.2; stroke-linecap: round; }
</style>
