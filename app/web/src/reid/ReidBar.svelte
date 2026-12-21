<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../app.svelte";
  import { plural } from "../format";
  import { settings } from "../settings.svelte";
  import { keysOf } from "../shortcuts.svelte";
  import { reid } from "./reid.svelte";

  onMount(() => { reid.start(); return () => reid.stop(); });
  const open = () => { reid.pressed = false; reid.hover(false); app.do("assistant"); };
  const connections = $derived(app.tabs.filter((s) => s.target.kind !== "local" && s.phase === "live").length);
  const line = $derived(reid.line);
</script>

<footer class="reid">
  <div class="stage" role="presentation" onmouseenter={() => reid.hover(true)} onmouseleave={() => reid.hover(false)}>
    <svg viewBox="0 2 64 26" width="96" height="39" aria-hidden="true">
      {@html reid.svg}
      {#if reid.hovering}<g class="bubble" class:on={reid.pressed}><rect x="20" y="2" width="8" height="5" /><rect class="dot" x="22" y="4" width="1" height="1" /><rect class="dot" x="25" y="4" width="1" height="1" /><rect x="21" y="7" width="1" height="1" /></g>{/if}
    </svg>
    <button class="who" aria-label="Open the assistant" onpointerdown={() => (reid.pressed = true)} onclick={open}></button>
  </div>
  <p class="say" aria-live="polite">
    {#if reid.hovering}<span class="hint">Open assistant <kbd>{keysOf("assistant")}</kbd></span>
    {:else if line}{#key line}<span class="msg">{#if line.act}<button class="act" onclick={() => { line.act?.(); reid.line = undefined; }}>{line.text}</button>{:else}{line.text}{/if}{#if line.by}<span class="by"> · {line.by}</span>{/if}</span>{/key}{/if}
  </p>
  {#if settings.reidStatus && connections}<span class="status">{plural(connections, "connection")}</span>{/if}
</footer>

<style>
  .reid { flex: none; height: 40px; box-sizing: border-box; border-top: 1px solid var(--line); background: var(--bg); display: flex; align-items: center; gap: 4px; padding-right: 16px; overflow: hidden; }
  .stage { position: relative; flex: none; width: 96px; height: 39px; align-self: flex-end; }
  .stage svg { display: block; overflow: visible; shape-rendering: crispEdges; }
  .who { all: unset; position: absolute; left: 0; top: 0; width: 44px; height: 39px; cursor: pointer; border-radius: 4px; }
  .who:focus-visible { outline: 1px solid var(--accent); outline-offset: -2px; }
  .bubble rect { fill: var(--muted); } .bubble.on rect { fill: var(--accent); } .bubble .dot { fill: var(--bg); }
  .say { flex: 1; min-width: 0; margin: 0; font: 400 12px/16px var(--ui); color: var(--body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .msg { animation: in 120ms ease-out; }
  .by, .hint { color: var(--muted); }
  .act { all: unset; cursor: pointer; } .act:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--line); }
  .act:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; border-radius: 2px; }
  kbd { font: inherit; color: var(--sec); margin-left: 6px; }
  .status { flex: none; font: 400 12px/16px var(--ui); color: var(--muted); }
  @keyframes in { from { opacity: 0; } }
  :global(.still) .msg { animation: none; }
  @media (prefers-reduced-motion: reduce) { .msg { animation: none; } }
</style>
