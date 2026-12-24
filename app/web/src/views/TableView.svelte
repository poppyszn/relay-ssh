<script lang="ts">
  import { onMount } from "svelte";
  import { copyText } from "../control";
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import Rows, { type Frame } from "./Rows.svelte";
  import type { Source } from "./source";
  import { sorted, type Table } from "./table";
  import { actionsFor, type ReadyAction } from "../actions/extension";
  let { table: t, source, frame, leave, command = "", act, sorting, empty }: { table: Table; source: Pick<Source, "lines" | "segs">; frame: Frame; leave: () => void; command?: string; act?: (a: ReadyAction) => void; sorting?: { by: number; down: boolean; pick: (column: number) => void } /* who made the rows puts them in order */; empty?: (row: number, column: number) => boolean } = $props();

  const CAP = 48; // characters; a longer value is cut, and shown whole when it is picked
  let by = $state(-1), down = $state(false), filtering = $state(false), filter = $state("");
  let cell: { row: number; col: number } | undefined = $state.raw(), said = $state("");
  let root: HTMLElement, rows: Rows;
  let pop: HTMLElement | undefined = $state(), where = $state.raw<{ top: number; left: number } | undefined>(), moved = $state(0);
  onMount(() => {
    const bump = () => moved++, seen = new ResizeObserver(bump);
    seen.observe(frame.page);
    const away = (e: PointerEvent) => { if (cell && !root.contains(e.target as Node)) cell = undefined; };
    document.addEventListener("pointerdown", away, true);
    addEventListener("resize", bump);
    return () => { seen.disconnect(); document.removeEventListener("pointerdown", away, true); removeEventListener("resize", bump); };
  });
  /** Keeps the picked-cell card next to its cell, inside the visible page, without moving the layout. */
  function place() {
    if (!pick || !pop) return;
    const el = root.querySelector<HTMLElement>(`.tr[data-i="${pick.row}"]`)?.querySelectorAll<HTMLElement>("[role=gridcell]")[pick.col];
    if (!el) return;
    const c = el.getBoundingClientRect(), r = root.getBoundingClientRect(), p = frame.page.getBoundingClientRect(), pad = 8;
    pop.style.maxWidth = `${Math.min(560, Math.max(200, p.width - pad * 2))}px`;
    const w = pop.offsetWidth, h = pop.offsetHeight;
    const left = Math.max(p.left - r.left + pad, Math.min(c.left - r.left, p.right - r.left - w - pad));
    let top = c.bottom - r.top + 6;
    if (c.bottom + 6 + h > p.bottom - pad) top = c.top - r.top - h - 6;
    top = Math.max(p.top - r.top + pad, top);
    where = { top, left };
  }
  $effect(() => { pick; pop; moved; if (!pick || !pop) where = undefined; else place(); });

  const order = $derived(by < 0 ? t.rows.map((_, i) => i) : sorted(t, source.lines, by, down));
  const shown = $derived.by(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? order.filter((i) => { const l = source.lines[t.rows[i].line].toLowerCase(); return words.every((w) => l.includes(w)); }) : order;
  });
  const sortedBy = $derived(sorting ? sorting.by : by), sortedDown = $derived(sorting ? sorting.down : down);
  const px = (w: number) => Math.ceil(w * frame.cw) + 24;
  const widths = $derived(t.columns.map((c) => px(Math.min(CAP, c.width))));
  const grid = $derived(widths.map((w) => `${w}px`).join(" "));
  const wide = $derived(widths.reduce((a, b) => a + b, 0));
  const tall = $derived(frame.ch + 4);
  const value = (r: number, c: number) => source.lines[t.rows[shown[r]].line].slice(...t.rows[shown[r]].cells[c]);
  const pick = $derived(cell && cell.row < shown.length ? cell : undefined);
  const acts = $derived(command && pick ? actionsFor(command, t, source, shown[pick.row]) : undefined);
  const choices = $derived(acts?.actions ?? []);
  function run(a: ReadyAction) { cell = undefined; said = ""; act?.(a); }

  function sort(c: number) {
    if (sorting) return sorting.pick(c);
    // Numbers are usually wanted highest first.
    const first = t.columns[c].numeric;
    if (by !== c) { by = c; down = first; } else if (down === first) down = !first; else by = -1;
    cell = undefined;
  }
  const copy = (what: string, text: string) => { void copyText(text); said = what; };
  function onkeydown(e: KeyboardEvent) {
    if (!pick || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[1-9]$/.test(e.key)) {
      const a = choices[+e.key - 1];
      if (a) { run(a); e.preventDefault(); e.stopPropagation(); }
      else if ((e.target as Element).closest(".act")) return;
      return;
    }
    const { row: r, col: c } = pick, go = (row: number, col: number) => { cell = { row: Math.min(shown.length - 1, Math.max(0, row)), col: Math.min(t.columns.length - 1, Math.max(0, col)) }; said = ""; if (row !== r) rows.reveal(cell.row); };
    const k = e.key.toLowerCase();
    if (k === "arrowup") go(r - 1, c); else if (k === "arrowdown") go(r + 1, c); else if (k === "arrowleft") go(r, c - 1); else if (k === "arrowright") go(r, c + 1);
    else if (k === "c") copy("Copied the cell", value(r, c));
    else if (k === "r") copy("Copied the row, exactly as printed", source.lines[t.rows[shown[r]].line]);
    else if (k === "k") copy(`Copied ${plural(shown.length, "value")} from ${t.columns[c].name}`, shown.map((_, i) => value(i, c)).join("\n"));
    else if (k === "escape") { cell = undefined; leave(); }
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  function choose(r: number, c: number) {
    if (!getSelection()?.isCollapsed) return; // text is being selected
    cell = pick?.row === r && pick.col === c ? undefined : { row: r, col: c }; said = "";
    if (cell) root.focus({ preventScroll: true });
  }

  export function search() { filtering = true; }
  export const lines = (from: number, to: number) => shown.slice(from, to + 1).map((i) => source.lines[t.rows[i].line]).join("\n");
  export const size = () => shown.length;
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="table" role="grid" aria-rowcount={shown.length} tabindex="-1" bind:this={root} {onkeydown}>
  {#if filtering}
    <Bar bind:value={filter} label="filter rows" close={() => { filtering = false; filter = ""; leave(); }}>
      <span>{count(shown.length)} of {plural(t.rows.length, "row")}</span>
    </Bar>
  {/if}
  {#each t.before as i (i)}<div class="note">{source.lines[i]}</div>{/each}
  <div class="scroll" data-keep onscroll={() => moved++}>
    <div style:min-width="{wide}px">
      <div class="head" role="row" style:grid-template-columns={grid}>
        {#each t.columns as c, i (i)}
          <button role="columnheader" class:num={c.numeric} class:pin={!i} aria-sort={sortedBy === i ? (sortedDown ? "descending" : "ascending") : "none"} title="Sort by {c.name || "this column"}" onclick={() => sort(i)}>{c.name}<span class="arrow">{sortedBy === i ? (sortedDown ? "↓" : "↑") : ""}</span></button>
        {/each}
      </div>
      <Rows bind:this={rows} n={shown.length} unit={tall} {frame}>
        {#snippet row(r)}
          {@const p = t.rows[shown[r]]}
          <div class="tr" role="row" data-i={r} class:on={pick?.row === r} style:grid-template-columns={grid}>
            {#each p.cells as [a, b], c (c)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div role="gridcell" tabindex="-1" class:num={t.columns[c].numeric} class:pin={!c} class:picked={pick?.row === r && pick.col === c} onclick={() => choose(r, c)}>{#if empty?.(shown[r], c)}<span class="null">null</span>{/if}{#each source.segs(p.line, a, b) as s}{#if s.css}<span style={s.css}>{s.text}</span>{:else}{s.text}{/if}{/each}</div>
            {/each}
          </div>
        {/snippet}
      </Rows>
    </div>
  </div>
  {#if !shown.length}
    <div class="none"><b>No rows match “{filter}”</b><div class="ui">{plural(t.rows.length, "row")} {t.rows.length === 1 ? "is" : "are"} hidden, not removed.</div></div>
  {/if}
  {#each t.after as i (i)}<div class="note">{source.lines[i]}</div>{/each}
  {#if pick}
    <div class="cell float" role="region" aria-label="Picked cell" bind:this={pop} style:top="{where?.top ?? 0}px" style:left="{where?.left ?? 0}px" style:visibility={where ? "visible" : "hidden"}>
      <div class="ui">{t.columns[pick.col].name}{pick.col ? ` · ${value(pick.row, 0)}` : ""}</div>
      <div class="whole">{value(pick.row, pick.col) || (empty?.(shown[pick.row], pick.col) ? "(null)" : "(empty)")}</div>
      {#if choices.length && acts}
        <div class="row-acts" role="group" aria-label="Actions for {acts.subject || 'this row'}">
          {#each choices as a, i (a.name)}
            <button class="b act" title={a.why} onclick={() => run(a)}><b>{i + 1}</b>{a.name}</button>
          {/each}
        </div>
      {/if}
      <div class="ui keys"><span><b>C</b> copy cell</span><span><b>R</b> copy row</span><span><b>K</b> copy column</span><span class="said">{said}</span><span>Esc to close</span></div>
    </div>
  {/if}
</div>

<style>
  .table { position: relative; outline: none; }
  .scroll { overflow-x: auto; overflow-y: hidden; margin-left: -8px; }
  .scroll::-webkit-scrollbar { height: 8px; }
  .scroll::-webkit-scrollbar-thumb { background: var(--line); border-radius: 4px; border: 2px solid var(--bg); }
  .head, .tr { display: grid; }
  .head button { padding: 0 8px; height: calc(24px * var(--k)); display: flex; align-items: center; gap: 4px; font: 400 calc(12px * var(--k)) / 1 var(--ui); letter-spacing: 0; color: var(--muted); white-space: nowrap; user-select: none; -webkit-user-select: none; }
  .head button:hover { color: var(--text); }
  .head .num { justify-content: flex-end; }
  .null { color: var(--muted); }
  .arrow:empty { display: none; }
  .tr > div { padding: 2px 8px; overflow: hidden; text-overflow: ellipsis; white-space: pre; border-radius: 3px; cursor: default; }
  .tr:hover > div, .tr.on > div { background: var(--l1); }
  .tr > div:not(:first-child):not(:last-child) { border-radius: 0; }
  .num { text-align: right; }
  .pin { position: sticky; left: 0; background: var(--bg); z-index: 1; }
  .tr .picked { box-shadow: inset 0 0 0 1px var(--accent); }
  .note { white-space: pre-wrap; margin: 8px 0; color: var(--sec); }
  .none { padding: 8px 0; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); letter-spacing: 0; }
  .none b { font-weight: 500; color: var(--text); }
  .cell { position: absolute; z-index: 4; margin: 0; width: max-content; min-width: min(280px, calc(100vw - 16px)); max-width: min(560px, calc(100vw - 16px)); padding: 10px 14px; animation: none; }
  .whole { color: var(--text); white-space: pre-wrap; word-break: break-all; margin: 6px 0 8px; max-height: 200px; overflow-y: auto; user-select: text; }
  .row-acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .act { padding: 4px 8px; border-color: var(--line); font-weight: 400; gap: 6px; }
  .act b { font: 400 calc(12px * var(--k)) / 1 var(--mono); color: var(--muted); }
  .act:hover { border-color: var(--outline); }
  .keys { display: flex; gap: 16px; font-family: var(--ui); letter-spacing: 0; }
  .keys b { color: var(--text); font-weight: 500; }
  .cell > .ui { font-family: var(--ui); letter-spacing: 0; }
  .said { color: var(--text); margin-left: auto; }
</style>
