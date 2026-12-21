<script lang="ts">
  // Generic structured view built from the reading engine's output, using shared building blocks.
  // Every row points back to its original line index so selection & Copy always return original text.
  import { onMount } from "svelte";
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import FoldGroup from "./blocks/FoldGroup.svelte";
  import SpanLine from "./blocks/SpanLine.svelte";
  import SummaryBar from "./blocks/SummaryBar.svelte";
  import type { Frame } from "./Rows.svelte";
  import type { ReadDoc } from "./read/read";
  import type { ReadLine } from "./read/sections";
  import type { Source } from "./source";

  let { doc, source, frame, leave }: { doc: ReadDoc; source: Source; frame: Frame; leave: () => void } = $props();

  let root: HTMLElement;
  let filtering = $state(false), filter = $state("");
  let openTrace: Set<number> = $state.raw(new Set());
  let openSections: Set<string> = $state.raw(new Set());
  let openTables: Set<number> = $state.raw(new Set());

  onMount(() => {
    const seen = new ResizeObserver(() => frame.resized());
    seen.observe(root);
    return () => seen.disconnect();
  });

  const flip = <T,>(set: Set<T>, x: T) => { const s = new Set(set); if (!s.delete(x)) s.add(x); return s; };
  const words = $derived(filter.toLowerCase().split(/\s+/).filter(Boolean));
  const matches = (l: ReadLine) => {
    if (!words.length) return true;
    const text = (l.text + " " + (l.trace?.map((i) => source.lines[i] ?? "").join(" ") ?? "")).toLowerCase();
    return words.every((w) => text.includes(w));
  };

  // Lines covered by an extracted template table (so we don't duplicate them in raw sections)
  const templated = $derived.by(() => {
    const set = new Set<number>();
    if (!words.length) for (const t of doc.templates) for (const r of t.rows) set.add(r.line);
    return set;
  });

  // Flat list of currently visible line ranges in display order, used for selection & copy
  const visibleRanges = $derived.by(() => {
    const out: [number, number][] = [];
    if (doc.errors.length) {
      for (const e of doc.errors) if (matches(e)) out.push([e.index, e.trace?.at(-1) ?? e.index]);
    }
    if (!words.length) {
      for (const t of doc.templates) if (openTables.has(t.from)) for (const r of t.rows) out.push([r.line, r.line]);
    }
    for (const s of doc.sections) {
      if (!openSections.has(s.id) && !words.length) continue;
      for (const l of s.lines) {
        if (templated.has(l.index) || (doc.errors.length && l.tone === "err")) continue;
        if (matches(l)) out.push([l.index, l.trace?.at(-1) ?? l.index]);
      }
    }
    return out;
  });

  const note = $derived.by(() => {
    const bits: string[] = [];
    if (doc.duration && !doc.headline.includes(doc.duration)) bits.push(doc.duration);
    if (doc.changedCount) bits.push(`${count(doc.changedCount)} new since last run`);
    bits.push(plural(doc.totalLines, "line"));
    return bits.join(" · ");
  });

  export function search() { filtering = true; }
  export const lines = (from: number, to: number) => {
    const picked = visibleRanges.slice(from, to + 1).sort((a, b) => a[0] - b[0]);
    const indices = new Set<number>();
    for (const [a, b] of picked) for (let i = a; i <= b; i++) indices.add(i);
    return [...indices].sort((a, b) => a - b).map((i) => source.lines[i] ?? "").join("\n");
  };
  export const size = () => visibleRanges.length;

  const rowIndex = (lineIdx: number) => visibleRanges.findIndex(([a]) => a === lineIdx);
</script>

<div class="read" bind:this={root}>
  {#if filtering}
    <Bar bind:value={filter} label="filter output" close={() => { filtering = false; filter = ""; leave(); }}>
      <span>{plural(visibleRanges.length, "line")}</span>
    </Bar>
  {/if}

  <SummaryBar headline={doc.headline} tone={doc.headlineTone} parts={doc.parts} {note} />

  {#if doc.addresses.length}
    <div class="addrs ui">
      {#each doc.addresses as a (a.text)}<span class="addr">{a.text}</span>{/each}
    </div>
  {/if}

  {#if doc.errors.length}
    {@const shownErrors = doc.errors.filter(matches)}
    {#if shownErrors.length}
      <FoldGroup title={plural(shownErrors.length, "error")} count={shownErrors.length} tone="err" open={true}>
        {#each shownErrors as e (e.index)}
          {@const hasTrace = !!e.trace?.length}
          {@const traceOn = openTrace.has(e.index) || words.length > 0}
          <div class="item" data-i={rowIndex(e.index)}>
            {#if hasTrace}
              <button class="eline" aria-expanded={traceOn} onclick={() => (openTrace = flip(openTrace, e.index))}>
                <span class="twist" aria-hidden="true">{traceOn ? "▾" : "▸"}</span>
                <SpanLine text={e.text} tokens={e.tokens} changed={e.changed} />
                {#if !traceOn}<span class="meta ui">{plural(e.trace!.length, "line")}</span>{/if}
              </button>
              {#if traceOn}
                <div class="trace">
                  {#each e.trace! as ti (ti)}<div class="tline">{source.lines[ti]}</div>{/each}
                </div>
              {/if}
            {:else}
              <div class="rline"><SpanLine text={e.text} tokens={e.tokens} changed={e.changed} /></div>
            {/if}
          </div>
        {/each}
      </FoldGroup>
    {/if}
  {/if}

  {#if !words.length && doc.templates.length}
    {#each doc.templates as t (t.from)}
      <FoldGroup
        title={t.headers.join(" · ")}
        count={t.rows.length}
        open={openTables.has(t.from)}
        ontoggle={() => (openTables = flip(openTables, t.from))}
      >
        <div class="ttable">
          <div class="trow thead ui" style:grid-template-columns="repeat({t.headers.length}, minmax(0, max-content))">
            {#each t.headers as h, hi (hi)}<span class="th">{h}</span>{/each}
          </div>
          {#each t.rows as r (r.line)}
            <div class="trow" data-i={rowIndex(r.line)} style:grid-template-columns="repeat({t.headers.length}, minmax(0, max-content))">
              {#each r.cells as c, ci (ci)}<span class="td">{c}</span>{/each}
            </div>
          {/each}
        </div>
      </FoldGroup>
    {/each}
  {/if}

  {#each doc.sections as s (s.id)}
    {@const shownLines = s.lines.filter((l) => !templated.has(l.index) && !(doc.errors.length && l.tone === "err") && matches(l))}
    {#if shownLines.length}
      {@const isOpen = openSections.has(s.id) || words.length > 0}
      <FoldGroup title={s.title} count={shownLines.length} tone={s.tone} open={isOpen} ontoggle={() => (openSections = flip(openSections, s.id))}>
        {#each shownLines as l (l.index)}
          <div class="rline" data-i={rowIndex(l.index)}><SpanLine text={l.text} tokens={l.tokens} changed={l.changed} /></div>
        {/each}
      </FoldGroup>
    {/if}
  {/each}
</div>

<style>
  .read { font-family: var(--mono); line-height: var(--row, calc(20px * var(--k))); color: var(--body); }
  .addrs { display: flex; flex-wrap: wrap; gap: 16px; margin: -6px 0 12px; color: var(--accent); font-family: var(--mono); font-size: calc(12px * var(--k)); }
  .item { position: relative; }
  .eline { position: relative; display: flex; align-items: baseline; gap: 8px; width: 100%; text-align: left; cursor: pointer; font: inherit; color: var(--body); }
  .eline:hover { background: var(--l1); border-radius: 3px; }
  .twist { position: absolute; left: -16px; width: 14px; color: var(--muted); }
  .meta { color: var(--muted); flex: none; margin-left: 6px; }
  .trace { padding-left: 16px; color: var(--sec); margin: 2px 0 6px; }
  .tline { white-space: pre-wrap; overflow-wrap: anywhere; }
  .rline { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ttable { margin: 8px 0 12px; overflow-x: auto; }
  .trow { display: grid; column-gap: 20px; align-items: baseline; }
  .thead { color: var(--muted); font-family: var(--ui); font-size: calc(12px * var(--k)); margin-bottom: 2px; }
  .td { white-space: pre; color: var(--body); }
</style>
