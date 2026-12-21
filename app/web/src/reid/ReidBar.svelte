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
    <svg viewBox="0 2 84 26" width="126" height="39" aria-hidden="true">
      {@html reid.svg}
      {#if reid.hovering}<g class="bubble" class:on={reid.pressed}><rect x="20" y="2" width="9" height="5" rx="0.5" /><rect class="dot d1" x="22" y="4" width="1" height="1" /><rect class="dot d2" x="24" y="4" width="1" height="1" /><rect class="dot d3" x="26" y="4" width="1" height="1" /><rect x="21" y="7" width="1" height="1" /></g>{/if}
    </svg>
    <button class="who" aria-label="Open the assistant" onpointerdown={() => (reid.pressed = true)} onclick={open}></button>
  </div>
  <p class="say" aria-live="polite">
    {#if reid.hovering}<span class="hint">Open assistant <kbd>{keysOf("assistant")}</kbd></span>
    {:else if line}{#key line.text + (line.by ?? "")}<span class="msg" class:out={line.fading}>{#if line.act}<button class="act" onclick={() => { line.act?.(); reid.line = undefined; }}>{line.text}</button>{:else}{line.text}{/if}{#if line.by}<span class="by"> · {line.by}</span>{/if}</span>{/key}{/if}
  </p>
  {#if settings.reidStatus && connections}<span class="status">{plural(connections, "connection")}</span>{/if}
</footer>

<style>
  .reid { flex: none; height: 40px; box-sizing: border-box; border-top: 1px solid var(--line); background: var(--bg); display: flex; align-items: center; gap: 4px; padding-right: 16px; overflow: hidden; }
  .stage { position: relative; flex: none; width: 126px; height: 39px; align-self: flex-end; }
  .stage svg { display: block; overflow: visible; shape-rendering: crispEdges; }
  .who { all: unset; position: absolute; left: 0; top: 0; width: 100%; height: 39px; cursor: pointer; border-radius: 4px; }
  .who:focus-visible { outline: 1px solid var(--accent); outline-offset: -2px; }
  .bubble rect { fill: var(--muted); } .bubble.on rect { fill: var(--accent); } .bubble .dot { fill: var(--bg); }
  .bubble .d1 { animation: dot 900ms steps(1) infinite; }
  .bubble .d2 { animation: dot 900ms steps(1) 300ms infinite; }
  .bubble .d3 { animation: dot 900ms steps(1) 600ms infinite; }
  .say { flex: 1; min-width: 0; margin: 0; font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); color: var(--body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .msg { display: inline; animation: in 120ms ease-out; transition: opacity 400ms ease-out; }
  .msg.out { opacity: 0; }
  .by, .hint { color: var(--muted); }
  .act { all: unset; cursor: pointer; } .act:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--line); }
  .act:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; border-radius: 2px; }
  kbd { font: inherit; color: var(--sec); margin-left: 6px; }
  .status { flex: none; font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); color: var(--muted); }
  @keyframes in { from { opacity: 0; } }
  @keyframes dot { 0%, 66% { opacity: 1; } 33% { opacity: 0.35; } }
  :global(.still) .msg, :global(.still) .dot { animation: none; transition: none; }
  @media (prefers-reduced-motion: reduce) { .msg, .dot { animation: none; transition: none; } }
</style>
