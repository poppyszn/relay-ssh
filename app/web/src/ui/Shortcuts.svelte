<script lang="ts">
  import { dialog as arrive } from "../motion";
  import { actions, app } from "../app.svelte";
  import { keysOf } from "../shortcuts.svelte";
  let box: HTMLElement;
  $effect(() => box.focus());
  const rows = [...actions.map((a) => ({ ...a, keys: keysOf(a.id) })).filter((a) => a.keys), { group: "Tabs", id: "", title: "Go to tab 1 to 8, or the last", keys: "⌘1 to ⌘9" }, { group: "Session", id: "", title: "Open a link, or a file at its line", keys: "⌘-click" }];
  const groups = [...new Set(rows.map((r) => r.group))];
</script>

<div class="veil" role="presentation" {@attach arrive} onpointerdown={(e) => { if (e.target === e.currentTarget) app.dismiss(); }}>
  <div class="box" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabindex="-1" bind:this={box} onkeydown={(e) => { e.stopPropagation(); if (e.key === "Escape") app.dismiss(); }}>
    <h2>Keyboard shortcuts</h2>
    <div class="cols">
      {#each groups as g (g)}
        <section><div class="ui">{g}</div>{#each rows.filter((r) => r.group === g) as r (r.title)}<div class="line"><span>{r.title}</span><span class="keys">{r.keys}</span></div>{/each}</section>
      {/each}
    </div>
    <div class="ui">Everything else, including every Control key, goes to your shell. Esc to close. <button onclick={() => { app.dismiss(); app.settings = "Shortcuts"; }}>Change shortcuts…</button></div>
  </div>
</div>

<style>
  .ui button { color: var(--text); margin-left: 12px; } .ui button:hover { text-decoration: underline; text-underline-offset: 3px; }
  .veil { position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; padding: 24px; }
  .box { width: 760px; max-width: 100%; max-height: 100%; overflow-y: auto; background: var(--l2); border-radius: 8px; box-shadow: 0 16px 48px var(--shadow); padding: 24px; outline: none; display: flex; flex-direction: column; gap: 16px; }
  h2 { margin: 0; font: 500 14px/20px var(--ui); color: var(--text); }
  .cols { columns: 2; column-gap: 48px; }
  section { break-inside: avoid; margin-bottom: 20px; }
  .line { display: flex; justify-content: space-between; gap: 16px; padding: 4px 0; }
  .keys { color: var(--text); white-space: nowrap; }
</style>
