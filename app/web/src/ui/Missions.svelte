<script lang="ts">
  // What needs you and what is running, in every tab. An answer is given in its tab, where the whole question is.
  import { app } from "../app.svelte";
  import Mark from "../agent/Mark.svelte";
  import { dialog as arrive } from "../motion";
  import Record from "./Record.svelte";
  import { doing, type Doing } from "../reid/menubar";

  const words = { needs: "Needs you", working: "Running", failed: "Failed", finished: "Finished" };
  const rows = $derived(doing());
  function open(d: Doing) {
    app.dismiss(); app.select(d.tab);
    if (d.state === "needs" && app.sideChat?.ask && app.sideChat.askTab === d.tab && !d.tab.talk?.asks.length) app.do("assistant"); else d.tab.focus();
  }
  let box: HTMLElement;
  $effect(() => box.focus());
</script>

<div class="veil" role="presentation" {@attach arrive} onpointerdown={(e) => { if (e.target === e.currentTarget) app.dismiss(); }}>
  <div class="box" role="dialog" aria-modal="true" aria-label="Mission control" tabindex="-1" bind:this={box} onkeydown={(e) => { e.stopPropagation(); if (e.key === "Escape") app.dismiss(); }}>
    <div class="top">
      <h2>Mission control</h2>
      <div class="pages" role="radiogroup" aria-label="Show">{#each [["now", "Now"], ["record", "What agents ran"]] as [id, title] (id)}<button role="radio" aria-checked={app.mission === id} onclick={() => (app.mission = id as typeof app.mission)}>{title}</button>{/each}</div>
      <button class="ui close" onclick={() => app.dismiss()}>Close <kbd>Esc</kbd></button>
    </div>
    {#if app.mission === "record"}<Record />
    {:else}
    {#if rows.length}
      <div class="now">
        {#each rows as d (d.tab.id)}
          <button title="Open its tab" onclick={() => open(d)}><span class={d.state}>{words[d.state]}</span><code>{d.what}</code><span class="ui from">{#if d.agent}<Mark of={d.agent} />{/if}{d.name}</span></button>
        {/each}
      </div>
    {:else}<div class="ui">Nothing is running, and nothing needs you.</div>{/if}
    {#if app.lately.length}
      <div class="lately">
        <h3 class="ui">Lately</h3>
        {#each app.lately as n (n.id)}{@const there = app.tabs.some((t) => t.id === n.tab)}
          <button disabled={!there} title={there ? "Open its tab" : "Its tab is closed"} onclick={() => { app.dismiss(); app.openNotice(n); }}>
            <span class="ui">{new Date(n.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span><span class:bad={n.bad}>{n.title}</span><code>{n.command}</code><span class="ui">{n.where}{n.detail ? ` · ${n.detail}` : ""}</span>
          </button>
        {/each}
      </div>
    {/if}
    {/if}
  </div>
</div>

<style>
  .veil { position: fixed; inset: 0; z-index: 12; display: grid; place-items: center; padding: 24px; }
  .box { width: 680px; max-width: 100%; max-height: 100%; overflow-y: auto; background: var(--l2); border-radius: 8px; box-shadow: 0 16px 48px var(--shadow); padding: 22px 24px; outline: none; display: flex; flex-direction: column; gap: 16px; }
  .lately { display: flex; flex-direction: column; } .lately h3 { margin: 0 0 4px; font-weight: 500; }
  .lately button, .now button { display: grid; grid-template-columns: 40px 140px minmax(0, 1fr) auto; gap: 12px; align-items: baseline; padding: 4px 8px; margin: 0 -8px; border-radius: 4px; color: var(--text); }
  .lately button:not(:disabled):hover, .now button:hover { background: var(--l1); } .lately button:disabled { color: var(--muted); } .lately .bad { color: var(--err); }
  .lately code, .now code { font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--mono); color: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .top { display: flex; align-items: baseline; gap: 12px; }
  .top h2 { margin: 0; font: 500 calc(14px * var(--k)) / calc(20px * var(--k)) var(--ui); color: var(--text); }
  .pages { display: flex; gap: 16px; } .pages button { color: var(--muted); font-size: calc(12px * var(--k)); } .pages button:hover, .pages [aria-checked="true"] { color: var(--text); }
  .pages [aria-checked="true"] { text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 2px; text-underline-offset: 6px; }
  .top .close { margin-left: auto; color: var(--text); }
  .now { display: flex; flex-direction: column; } .now button { grid-template-columns: 88px minmax(0, 1fr) auto; }
  .now .needs { color: var(--warn); } .now .failed { color: var(--err); } .from { display: flex; align-items: center; gap: 4px; }
  .close:hover { text-decoration: underline; text-underline-offset: 3px; }
</style>
