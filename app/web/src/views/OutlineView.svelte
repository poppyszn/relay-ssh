<script lang="ts">
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import type { Outline } from "./json";
  import Rows, { type Frame } from "./Rows.svelte";
  let { outline: o, frame, leave }: { outline: Outline; frame: Frame; leave: () => void } = $props();

  let closed: Set<number> = $state.raw(new Set()), searching = $state(false), text = $state(""), at = $state(0), list: Rows;
  const shown = $derived.by(() => { const out: number[] = []; for (let i = 0; i < o.lines.length; i++) { out.push(i); if (closed.has(i)) i = o.last[i]; } return out; });
  const hits = $derived.by(() => { const q = text.toLowerCase(); return q ? o.lines.flatMap((l, i) => (l.toLowerCase().includes(q) ? [i] : [])) : []; });
  const now = $derived(hits.length ? hits[Math.min(at, hits.length - 1)] : -1);
  $effect(() => { text; at = 0; });
  $effect(() => {
    if (now < 0) return;
    const s = new Set([...closed].filter((c) => !(c < now && o.last[c] >= now)));
    if (s.size !== closed.size) closed = s;
    queueMicrotask(() => list?.reveal(shown.indexOf(now)));
  });
  const flip = (i: number) => { const s = new Set(closed); if (!s.delete(i)) s.add(i); closed = s; };
  const LINE = /^(\s*(?:- +)*)(?:("[^"]*"|'[^']*'|[^\s#:][^:]*?)(:)(\s+|$))?(.*)$/;
  function parts(l: string) {
    if (/^\s*(#|---)/.test(l)) return { lead: "", key: "", colon: "", gap: "", value: l, kind: "dim" };
    const [, lead, key = "", colon = "", gap = "", value] = LINE.exec(l)!;
    return { lead, key, colon, gap, value, kind: /^-?[\d.]+$/.test(value) ? "num" : /^(true|false|null|~)$/.test(value) ? "wrd" : "str" };
  }
  const height = (i: number) => Math.max(1, Math.ceil(o.lines[shown[i]].length / Math.max(20, frame.cols - 2)));

  export function search() { searching = true; }
  export const lines = (from: number, to: number) => shown.slice(from, to + 1).flatMap((i) => (closed.has(i) ? o.lines.slice(i, o.last[i] + 1) : [o.lines[i]])).join("\n");
  export const size = () => shown.length;
</script>

<div class="outline">
  {#if searching}
    <Bar bind:value={text} label="search" close={() => { searching = false; text = ""; leave(); }}
      onkey={(e) => { const d = e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : e.key === "ArrowDown" || e.key === "Enter" ? 1 : 0; if (d && hits.length) at = (at + d + hits.length) % hits.length; return !!d; }}>
      {#if text}<span>{hits.length ? `${count(Math.min(at, hits.length - 1) + 1)} of ${plural(hits.length, "match", "matches")}` : "No matches"}</span>{/if}
    </Bar>
  {/if}
  <Rows bind:this={list} n={shown.length} unit={frame.ch} lines={height} {frame}>
    {#snippet row(r)}
      {@const i = shown[r]}{@const p = parts(o.lines[i])}
      <div class="line" data-i={r} class:now={i === now}>{#if o.last[i] > i}<button class="twist" style:left="{o.indent[i]}ch" aria-label={closed.has(i) ? "Open" : "Close"} onclick={() => flip(i)}>{closed.has(i) ? "▸" : "▾"}</button>{/if}<span>{p.lead}</span><span class="key">{p.key}</span>{p.colon}{p.gap}<span class={p.kind}>{p.value}</span>{#if closed.has(i)}<button class="inside" onclick={() => flip(i)}> {plural(o.last[i] - i, "line")}</button>{/if}</div>
    {/snippet}
  </Rows>
</div>

<style>
  .outline { margin-left: -2ch; }
  .line { position: relative; padding-left: 2ch; min-height: var(--row); line-height: var(--row); white-space: break-spaces; word-break: break-all; }
  .now { background: var(--selbg); }
  .twist { position: absolute; width: 2ch; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .inside { color: var(--muted); margin-left: 1ch; }
  .twist:hover, .inside:hover { color: var(--text); }
  .key { color: var(--text); }
  .str { color: var(--ansi-3); } .num { color: var(--ansi-4); } .wrd { color: var(--ansi-5); } .dim { color: var(--muted); }
</style>
