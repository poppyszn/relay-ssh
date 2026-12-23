<script lang="ts">
  // Generic structured view built from the reading engine's output, composing shared building blocks.
  // Non-error sections start collapsed so the summary bar is immediately visible.
  // Every row points back to its original line index so selection & Copy always return original text.
  import { onMount } from "svelte";
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import DiffBlock from "./blocks/DiffBlock.svelte";
  import FoldGroup from "./blocks/FoldGroup.svelte";
  import KeyValues, { type KVItem } from "./blocks/KeyValues.svelte";
  import Part from "./blocks/Part.svelte";
  import SpanLine from "./blocks/SpanLine.svelte";
  import SummaryBar from "./blocks/SummaryBar.svelte";
  import Timeline from "./blocks/Timeline.svelte";
  import type { Frame } from "./Rows.svelte";
  import type { ReadDoc } from "./read/read";
  import type { ReadLine } from "./read/sections";
  import type { Source } from "./source";

  let { doc, source, frame, leave }: { doc: ReadDoc; source: Source; frame: Frame; leave: () => void } = $props();

  let root: HTMLElement;
  let filtering = $state(false), filter = $state("");
  let changedOnly = $state(false);
  let openTrace: Set<number> = $state.raw(new Set());
  let openSections: Set<string> = $state.raw(new Set());
  let openTables: Set<number> = $state.raw(new Set());
  let openDiffs: Set<number> = $state.raw(new Set());
  let openTimeline = $state(false);

  onMount(() => {
    const seen = new ResizeObserver(() => frame.resized());
    seen.observe(root);
    return () => seen.disconnect();
  });

  const flip = <T,>(set: Set<T>, x: T) => { const s = new Set(set); if (!s.delete(x)) s.add(x); return s; };
  const words = $derived(filter.toLowerCase().split(/\s+/).filter(Boolean));
  const matches = (l: ReadLine) => {
    if (changedOnly && !l.changed) return false;
    if (!words.length) return true;
    const text = (l.text + " " + (l.trace?.map((i) => source.lines[i] ?? "").join(" ") ?? "")).toLowerCase();
    return words.every((w) => text.includes(w));
  };

  // Service addresses presented as copyable key-values
  const serviceKVs: KVItem[] = $derived(
    doc.shape === "service"
      ? doc.addresses.map((a, i) => ({ key: i === 0 ? "Address" : `Address ${i + 1}`, value: a.text, line: a.line, copyable: true }))
      : doc.kvItems,
  );

  // Lines covered by an extracted template table or timeline (avoid duplicating in raw sections)
  const templated = $derived.by(() => {
    const set = new Set<number>();
    if (!words.length && !changedOnly) for (const t of doc.templates) for (const r of t.rows) set.add(r.line);
    return set;
  });

  // Flat list of currently visible line ranges in display order, used for selection & copy
  const visibleRanges = $derived.by(() => {
    const out: [number, number][] = [];
    if (doc.shape === "diff") {
      for (const f of doc.diffFiles) {
        for (const n of f.before) out.push([n.line, n.line]);
        if (openDiffs.has(f.from) || words.length > 0) for (const d of f.lines) out.push([d.line, d.line]);
        for (const n of f.after ?? []) out.push([n.line, n.line]);
      }
      return out;
    }
    if (doc.errors.length) {
      for (const e of doc.errors) if (matches(e)) out.push([e.index, e.trace?.at(-1) ?? e.index]);
    }
    if (!words.length && !changedOnly && doc.steps.length && openTimeline) {
      for (const s of doc.steps) {
        out.push([s.line, s.line]);
        if (s.details) for (const d of s.details) out.push([d.line, d.line]);
      }
    }
    if (!words.length && !changedOnly) {
      for (const t of doc.templates) if (openTables.has(t.from)) for (const r of t.rows) out.push([r.line, r.line]);
    }
    for (const s of doc.sections) {
      if (!openSections.has(s.id) && !words.length && !changedOnly) continue;
      for (const l of s.lines) {
        if (templated.has(l.index) || (doc.errors.length && l.tone === "err")) continue;
        if (matches(l)) out.push([l.index, l.trace?.at(-1) ?? l.index]);
      }
    }
    return out;
  });

  const shownSections = $derived(doc.sections.map((s) => ({ s, shownLines: s.lines.filter((l) => !templated.has(l.index) && !(doc.errors.length && l.tone === "err") && matches(l)) })).filter((x) => x.shownLines.length));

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

  const rowMap = $derived.by(() => {
    const m = new Map<number, number>();
    for (let i = 0; i < visibleRanges.length; i++) if (!m.has(visibleRanges[i][0])) m.set(visibleRanges[i][0], i);
    return m;
  });
  const rowIndex = (lineIdx: number) => rowMap.get(lineIdx) ?? -1;
</script>

{#snippet notes(list: { line: number; text: string }[] | undefined)}
  {#each list ?? [] as n (n.line)}<div class="rline" data-i={rowIndex(n.line)}>{n.text}</div>{/each}
{/snippet}

<div class="read" bind:this={root}>
  {#if filtering}
    <Bar bind:value={filter} label="filter output" close={() => { filtering = false; filter = ""; leave(); }}>
      <span>{plural(visibleRanges.length, "line")}</span>
    </Bar>
  {/if}

  <div class="header">
    <SummaryBar headline={doc.headline} tone={doc.headlineTone} parts={doc.parts} {note} />
    {#if doc.changedCount > 0}
      <button class="toggle ui" class:on={changedOnly} aria-pressed={changedOnly} onclick={() => (changedOnly = !changedOnly)}>
        {changedOnly ? "Showing changed" : "Changed only"}
      </button>
    {/if}
  </div>

  {#if serviceKVs.length && !changedOnly}
    <KeyValues items={serviceKVs} {rowIndex} />
  {/if}

  {#if doc.shape === "diff"}
    <Part items={doc.diffFiles}>{#snippet item(f)}
      {@const isOpen = openDiffs.has(f.from) || words.length > 0}
      {@render notes(f.before)}
      <FoldGroup
        title={`${f.name}  +${f.added} -${f.removed}`}
        count={f.lines.length}
        open={isOpen}
        ontoggle={() => (openDiffs = flip(openDiffs, f.from))}
      >
        <DiffBlock lines={f.lines} {rowIndex} />
      </FoldGroup>
      {@render notes(f.after)}
    {/snippet}</Part>
  {:else}
    {#if doc.errors.length}
      {@const shownErrors = doc.errors.filter(matches)}
      {#if shownErrors.length}
        <FoldGroup title={plural(shownErrors.length, "error")} count={shownErrors.length} tone="err" open={true}>
          <Part items={shownErrors}>{#snippet item(e)}
            {@const hasTrace = !!e.trace?.length}
            {@const traceOn = openTrace.has(e.index) || words.length > 0}
            <div class="item" data-i={rowIndex(e.index)}>
              {#if hasTrace}
                <button class="eline" aria-expanded={traceOn} onclick={() => (openTrace = flip(openTrace, e.index))}>
                  <span class="twist" aria-hidden="true">{traceOn ? "▾" : "▸"}</span>
                  <SpanLine text={e.text} tokens={e.tokens} changed={e.changed} />
                  {#if !traceOn}<span class="meta ui">{plural(e.trace!.length, "line")}</span>{/if}
                </button>
                {#if e.diff?.length}
                  <div class="adiff"><DiffBlock lines={e.diff} {rowIndex} /></div>
                {/if}
                {#if traceOn}
                  <div class="trace">
                    <Part items={e.trace!}>{#snippet item(ti)}<div class="tline">{source.lines[ti]}</div>{/snippet}</Part>
                  </div>
                {/if}
              {:else}
                <div class="rline"><SpanLine text={e.text} tokens={e.tokens} changed={e.changed} /></div>
              {/if}
            </div>
          {/snippet}</Part>
        </FoldGroup>
      {/if}
    {/if}

    {#if !words.length && !changedOnly && doc.steps.length}
      <FoldGroup
        title={plural(doc.steps.length, "step")}
        count={doc.steps.length}
        open={openTimeline}
        ontoggle={(v) => (openTimeline = v)}
      >
        <Timeline steps={doc.steps} {rowIndex} />
      </FoldGroup>
    {/if}

    {#if !words.length && !changedOnly && doc.templates.length}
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
            <Part items={t.rows}>{#snippet item(r)}
              <div class="trow" data-i={rowIndex(r.line)} style:grid-template-columns="repeat({t.headers.length}, minmax(0, max-content))">
                {#each r.cells as c, ci (ci)}<span class="td">{c}</span>{/each}
              </div>
            {/snippet}</Part>
          </div>
        </FoldGroup>
      {/each}
    {/if}

    {#if doc.shape !== "kv"}
      <Part items={shownSections}>{#snippet item({ s, shownLines })}
          {@const isOpen = openSections.has(s.id) || words.length > 0 || changedOnly}
          <FoldGroup title={s.title} count={shownLines.length} tone={s.tone} open={isOpen} ontoggle={() => (openSections = flip(openSections, s.id))}>
            <Part items={shownLines}>{#snippet item(l)}<div class="rline" data-i={rowIndex(l.index)}><SpanLine text={l.text} tokens={l.tokens} changed={l.changed} /></div>{/snippet}</Part>
          </FoldGroup>
      {/snippet}</Part>
    {/if}
  {/if}
</div>

<style>
  .read { font-family: var(--mono); line-height: var(--row, calc(20px * var(--k))); color: var(--body); }
  .header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  .toggle { flex: none; cursor: pointer; color: var(--muted); padding: 2px 6px; border-radius: 3px; }
  .toggle:hover { color: var(--text); background: var(--l1); }
  .toggle.on { color: var(--accent); background: var(--l1); }
  .item { position: relative; }
  .eline { position: relative; display: flex; align-items: baseline; gap: 8px; width: 100%; text-align: left; cursor: pointer; font: inherit; color: var(--body); }
  .eline:hover { background: var(--l1); border-radius: 3px; }
  .twist { position: absolute; left: -16px; width: 14px; color: var(--muted); }
  .meta { color: var(--muted); flex: none; margin-left: 6px; }
  .adiff { padding-left: 16px; }
  .trace { padding-left: 16px; color: var(--sec); margin: 2px 0 6px; }
  .tline { white-space: pre-wrap; overflow-wrap: anywhere; }
  .rline { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ttable { margin: 4px 0 8px; overflow-x: auto; }
  .trow { display: grid; column-gap: 20px; align-items: baseline; }
  .thead { color: var(--muted); font-family: var(--ui); font-size: calc(12px * var(--k)); margin-bottom: 2px; }
  .td { white-space: pre; color: var(--body); }
</style>
