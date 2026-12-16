<script lang="ts">
  import { copyText } from "../control";
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import { Kind, closedAtFirst, rows as rowsOf, type Tree } from "./json";
  import Rows, { type Frame } from "./Rows.svelte";
  let { tree: t, frame, leave }: { tree: Tree; frame: Frame; leave: () => void } = $props();

  // svelte-ignore state_referenced_locally
  let closed: Set<number> = $state.raw(closedAtFirst(t)), picked = $state(-1), said = $state("");
  let searching = $state(false), text = $state(""), at = $state(0);
  let root: HTMLElement, list: Rows;
  const shown = $derived(rowsOf(t, closed));
  const hits = $derived.by(() => {
    const q = text.toLowerCase(), out: number[] = [];
    if (q) for (let n = 0; n < t.size && out.length < 10_000; n++) if (t.key(n).toLowerCase().includes(q) || (!t.box(n) && t.value(n).toLowerCase().includes(q))) out.push(n);
    return out;
  });
  const now = $derived(searching && hits.length ? hits[Math.min(at, hits.length - 1)] : -1);
  $effect(() => { if (now >= 0) show(now); });
  $effect(() => { text; at = 0; });

  function show(n: number) {
    let next = closed;
    for (let p = t.parent[n]; p >= 0; p = t.parent[p]) if (next.has(p)) { next = new Set(next); next.delete(p); }
    closed = next;
    queueMicrotask(() => { const i = rowsOf(t, closed).indexOf(n * 2); if (i >= 0) list?.reveal(i); });
  }
  const flip = (n: number) => { const s = new Set(closed); if (!s.delete(n)) s.add(n); closed = s; };
  const comma = (n: number) => (t.parent[n] >= 0 && t.place[n] < t.count[t.parent[n]] - 1 ? "," : "");
  const ends = (n: number) => (t.kind[n] === Kind.Object ? "{}" : "[]");
  const inside = (n: number) => (t.kind[n] === Kind.Object ? plural(t.count[n], "key") : plural(t.count[n], "item"));
  const keyed = (n: number) => t.parent[n] >= 0 && t.kind[t.parent[n]] === Kind.Object;
  /** The row as shown, for copying a selection. */
  function line(r: number) {
    const n = r >> 1, pad = "  ".repeat(t.depth[n]), key = keyed(n) ? `${t.key(n)}: ` : "";
    if (r & 1) return pad + ends(n)[1] + comma(n);
    if (!t.box(n)) return pad + key + t.value(n) + comma(n);
    if (!t.count[n]) return pad + key + ends(n) + comma(n);
    return closed.has(n) ? pad + key + t.value(n) + comma(n) : pad + key + ends(n)[0];
  }
  const height = (i: number) => {
    const n = shown[i] >> 1;
    return t.box(n) ? 1 : Math.max(1, Math.ceil(((keyed(n) ? t.keyTo[n] - t.keyFrom[n] + 2 : 0) + t.to[n] - t.from[n] + 1) / Math.max(20, frame.cols - 4 - t.depth[n] * 2)));
  };
  const all = (shut: boolean) => { const s = new Set<number>(); if (shut) for (let n = 0; n < t.size; n++) if (t.box(n) && t.count[n] && t.depth[n]) s.add(n); closed = s; };
  const copy = (path: boolean, n = picked) => { void copyText(path ? t.path(n) : t.copy(n)); said = path ? `Copied ${t.path(n)}` : "Copied the value"; };

  function onkeydown(e: KeyboardEvent) {
    if (picked < 0 || e.metaKey || e.ctrlKey) return;
    const i = shown.indexOf(picked * 2), k = e.key.toLowerCase();
    const go = (d: number) => { let j = i + d; while (shown[j] & 1) j += d; if (shown[j] !== undefined) { picked = shown[j] >> 1; said = ""; list.reveal(j); } };
    if (k === "arrowdown") go(1); else if (k === "arrowup") go(-1);
    else if (k === "arrowright" && e.altKey) all(false); else if (k === "arrowleft" && e.altKey) all(true);
    else if (k === "arrowright") { if (closed.has(picked)) flip(picked); else go(1); }
    else if (k === "arrowleft") { if (t.box(picked) && t.count[picked] && !closed.has(picked)) flip(picked); else if (t.parent[picked] >= 0) { picked = t.parent[picked]; list.reveal(shown.indexOf(picked * 2)); } }
    else if (e.altKey) return;
    else if (k === "c") copy(false); else if (k === "p") copy(true);
    else if (k === "escape") { picked = -1; leave(); }
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  function choose(n: number) {
    if (!getSelection()?.isCollapsed) return;
    picked = n; said = "";
    root.focus({ preventScroll: true });
  }

  export function search() { searching = true; }
  export const lines = (from: number, to: number) => shown.slice(from, to + 1).map(line).join("\n");
  export const size = () => shown.length;
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="tree" role="tree" tabindex="-1" bind:this={root} {onkeydown}>
  {#if searching}
    <Bar bind:value={text} label="search keys and values" close={() => { searching = false; text = ""; leave(); }}
      onkey={(e) => { const d = e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : e.key === "ArrowDown" || e.key === "Enter" ? 1 : 0; if (d && hits.length) at = (at + d + hits.length) % hits.length; return !!d; }}>
      {#if text}<span>{hits.length ? `${count(Math.min(at, hits.length - 1) + 1)} of ${plural(hits.length, "match", "matches")}` : "No matches"}</span>{/if}
      {#if now >= 0}<span class="path">{t.path(now)}</span><button onclick={() => copy(true, now)}>Copy path</button><button onclick={() => copy(false, now)}>Copy value</button>{/if}
    </Bar>
  {/if}
  <Rows bind:this={list} n={shown.length} unit={frame.ch} lines={height} {frame}>
    {#snippet row(i)}
      {@const n = shown[i] >> 1}{@const end = shown[i] & 1}{@const box = t.box(n) && t.count[n] > 0}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_role_has_required_aria_props -->
      <div class="line" role="treeitem" tabindex="-1" data-i={i} data-keep class:picked={picked === n && !end} class:now={now === n && !end} aria-expanded={box ? !closed.has(n) : undefined} style:padding-left="{t.depth[n] * 2 + 2}ch" onclick={() => choose(n)}>
        {#if end}{ends(n)[1]}{comma(n)}
        {:else}
          {#if box}<button class="twist" style:left="{t.depth[n] * 2}ch" aria-label={closed.has(n) ? "Open" : "Close"} onclick={(e) => { e.stopPropagation(); flip(n); }}>{closed.has(n) ? "▸" : "▾"}</button>{/if}{#if keyed(n)}<span class="key">{t.key(n)}</span>{": "}{/if}{#if t.box(n)}{#if !box}{ends(n)}{comma(n)}{:else if closed.has(n)}{ends(n)[0]} <button class="inside" onclick={(e) => { e.stopPropagation(); flip(n); }}>{inside(n)}</button> {ends(n)[1]}{comma(n)}{:else}{ends(n)[0]}{/if}{:else}<span class={["", "", "str", "num", "wrd"][t.kind[n]]}>{t.value(n)}</span>{comma(n)}{/if}
          {#if picked === n}<span class="acts2 ui">{#if said}<span>{said}</span>{/if}<button onclick={(e) => { e.stopPropagation(); copy(false); }}>Copy value <kbd>C</kbd></button><button onclick={(e) => { e.stopPropagation(); copy(true); }}>Copy path <kbd>P</kbd></button></span>{/if}
        {/if}
      </div>
    {/snippet}
  </Rows>
</div>

<style>
  .tree { outline: none; margin-left: -2ch; }
  .line { position: relative; min-height: var(--row); line-height: var(--row); word-break: break-all; border-radius: 3px; cursor: default; }
  .line:hover, .picked { background: var(--l1); }
  .now { background: var(--selbg) !important; }
  .twist { position: absolute; width: 2ch; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .inside { color: var(--muted); }
  .twist:hover, .inside:hover { color: var(--text); }
  .key { color: var(--text); }
  .str { color: var(--ansi-3); }
  .num { color: var(--ansi-4); }
  .wrd { color: var(--ansi-5); }
  .path { font-family: var(--mono); color: var(--text); overflow: hidden; text-overflow: ellipsis; }
  .acts2 { position: absolute; right: 0; top: 0; display: flex; gap: 16px; padding: 0 8px; background: var(--l1); line-height: var(--row); font-family: var(--ui); letter-spacing: 0; user-select: none; -webkit-user-select: none; }
  .acts2 button { color: var(--text); }
</style>
