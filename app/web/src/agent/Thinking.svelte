<script lang="ts">
  // That an agent is at work while nothing new can be read: the words move, and after a while there is a time.
  import { onMount } from "svelte";
  import { elapsed } from "../format";
  import { fade } from "../motion";
  import type { AgentId } from "./agents";
  import Mark from "./Mark.svelte";
  let { of: id, about = "" }: { of: AgentId; about?: string } = $props();
  const since = Date.now();
  let now = $state(since);
  onMount(() => { const t = setInterval(() => { now = Date.now(); }, 1000); return () => clearInterval(t); });
</script>

<div class="thinking ui" {@attach fade}><span class="m"><Mark of={id} /></span><span class="words" role="status">{about || "Thinking"}</span>{#if now - since >= 3000}<span>{elapsed(now - since)}</span>{/if}</div>

<style>
  .thinking { display: flex; align-items: center; gap: 6px; margin: 0; font-family: var(--ui); letter-spacing: 0; user-select: none; -webkit-user-select: none; }
  .m { display: inline-flex; animation: breathe 1.6s ease-in-out infinite; } .m :global(.mark-of) { margin: 0; }
  @keyframes breathe { 50% { opacity: 0.35; scale: 0.86; } }
  .words { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: transparent; background: linear-gradient(90deg, var(--muted) 35%, var(--text) 50%, var(--muted) 65%) 100% 0 / 300% 100%; background-clip: text; -webkit-background-clip: text; animation: sweep 2.2s linear infinite; }
  @keyframes sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }
  :global(.still) .words { color: var(--muted); background: none; }
  @media (prefers-reduced-motion: reduce) { .words { color: var(--muted); background: none; } }
</style>
