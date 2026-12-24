<script lang="ts">
  // What lies over the panes: the lines between them, and where something that is dragged would go.
  import { app, tabLabel } from "../app.svelte";
  import { edges, type Edge } from "../panes";
  import { drag } from "./drag.svelte";
  let box: HTMLElement;
  const lines = $derived(app.splitting === undefined ? [] : edges(app.splitting));
  const at = (e: Edge) => (e.dir === "row" ? e.area.x + e.area.w * e.at : e.area.y + e.area.h * e.at);
  const place = (e: Edge) => (e.dir === "row" ? `left: ${at(e) * 100}%; top: ${e.area.y * 100}%; height: ${e.area.h * 100}%` : `top: ${at(e) * 100}%; left: ${e.area.x * 100}%; width: ${e.area.w * 100}%`);
  function pull(ev: PointerEvent & { currentTarget: HTMLElement }, e: Edge) {
    if (ev.button) return;
    ev.preventDefault();
    const el = ev.currentTarget, r = box.getBoundingClientRect();
    el.setPointerCapture(ev.pointerId);
    let next = 0, x = 0, y = 0; // once a frame: every step gives the terminals another size
    el.onpointermove = (m) => { x = m.clientX; y = m.clientY; next ||= requestAnimationFrame(() => { next = 0; app.resize(e.path, e.dir === "row" ? ((x - r.left) / r.width - e.area.x) / e.area.w : ((y - r.top) / r.height - e.area.y) / e.area.h); }); };
    el.onlostpointercapture = () => { el.onpointermove = null; app.current?.focus(); };
  }
  function keys(ev: KeyboardEvent, e: Edge) {
    const by = (e.dir === "row" ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[ev.key as "ArrowLeft"];
    if (by && !ev.metaKey) { ev.preventDefault(); app.resize(e.path, (edges(app.splitting!).find((x) => x.path === e.path)?.at ?? e.at) + by * 0.02); }
    else if (ev.key === "Escape") { ev.preventDefault(); app.current?.focus(); }
  }
  const over = $derived.by(() => {
    const t = drag.spot;
    if (!t || !("on" in t)) return "";
    const a = app.view.get(t.on.id), row = t.side === "left" || t.side === "right";
    if (!a) return "";
    const w = row ? a.w / 2 : a.w, h = row ? a.h : a.h / 2;
    return `left: ${(t.side === "right" ? a.x + w : a.x) * 100}%; top: ${(t.side === "bottom" ? a.y + h : a.y) * 100}%; width: ${w * 100}%; height: ${h * 100}%`;
  });
</script>

<div class="lines" bind:this={box}>
  {#each lines as e (e.path)}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="edge {e.dir}" style={place(e)} role="separator" tabindex="0" aria-label="Size of the panes" aria-orientation={e.dir === "row" ? "vertical" : "horizontal"} aria-valuenow={Math.round(e.at * 100)} aria-valuemin={10} aria-valuemax={90}
      title="Drag to resize, double-click for equal halves" onpointerdown={(ev) => pull(ev, e)} ondblclick={() => app.resize(e.path, 0.5)} onkeydown={(ev) => keys(ev, e)}></div>
  {/each}
  {#if over}<div class="drop" style={over}></div>{/if}
</div>
{#if drag.what}
  {@const l = tabLabel(drag.what.s, true)}
  <div class="held float" style="left: {drag.x + 12}px; top: {drag.y + 12}px">{drag.what.whole ? l.all : l.name}</div>
  {#if drag.spot && !("on" in drag.spot)}<div class="mark" style="left: {drag.spot.x}px"></div>{/if}
{/if}

<style>
  .lines { position: absolute; inset: 0; pointer-events: none; z-index: 5; }
  .edge { position: absolute; pointer-events: auto; outline: none; }
  .edge::after { content: ""; position: absolute; background: var(--line); }
  .row { width: 9px; margin-left: -4px; cursor: col-resize; } .row::after { left: 4px; width: 1px; top: 0; bottom: 0; }
  .column { height: 5px; margin-top: -4px; cursor: row-resize; }
  .edge:hover::after { background: var(--muted); } .edge:focus-visible::after { background: var(--accent); }
  .column::after { top: 4px; height: 1px; left: 0; right: 0; }
  .drop { position: absolute; background: var(--selbg); box-shadow: inset 0 0 0 1px var(--accent); transition: left 0.12s, top 0.12s, width 0.12s, height 0.12s; }
  .held { position: fixed; z-index: 20; pointer-events: none; padding: 4px 10px; font: 400 12px/18px var(--ui); color: var(--text); max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mark { position: fixed; z-index: 20; top: 9px; width: 2px; height: 22px; margin-left: -1px; background: var(--accent); pointer-events: none; }
  :global(.dragging), :global(.dragging *) { cursor: grabbing !important; user-select: none !important; -webkit-user-select: none !important; }
  :global(.still) .drop { transition: none; }
</style>
