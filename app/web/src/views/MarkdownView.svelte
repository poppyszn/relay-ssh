<script lang="ts">
  import { flushSync, onMount, untrack } from "svelte";
  import { ask, copyText } from "../control";
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import { anchor, outside, type Bit, type Block, type Doc } from "./markdown";
  import type { Frame } from "./Rows.svelte";
  let { doc, source, frame, leave }: { doc: Doc; source: string[]; frame: Frame; leave: () => void } = $props();

  let closed: Set<number> = $state.raw(new Set()), searching = $state(false), text = $state(""), at = $state(0), copied = $state(-1);
  let root: HTMLElement;
  const b = $derived(doc.blocks);
  // Drawn in groups, and only those near the screen: a long document that is all on the page slows down everything
  // printed after it. The others keep their place with the height they had, or a guess that is put right when they
  // come near. A table draws its own rows, and what is under a closed heading isn't there.
  const GROUP = 40, NEAR = 1200;
  const groups = $derived.by(() => {
    const out: { key: number; list: number[] }[] = [];
    for (let i = 0; i < b.length; i++) {
      const key = Math.floor(i / GROUP);
      if (b[i].kind !== "tr") { if (out.at(-1)?.key !== key) out.push({ key, list: [] }); out.at(-1)!.list.push(i); }
      if (closed.has(i)) i = doc.last[i];
    }
    return out;
  });
  // The end first, where the page is.
  let near: Set<number> = $state.raw(new Set(untrack(() => groups.slice(-3).map((g) => g.key))));
  let known = new Map<number, number>(), wide = 0;
  const guess = (list: number[]) => list.reduce((n, i) => {
    const x = b[i], long = x.text.split("\n").reduce((m, l) => m + Math.max(1, Math.ceil(l.length / 100)), 0);
    return n + gap(i) + (x.kind === "code" || x.kind === "meta" ? long * 20 + 24 : x.kind === "table" ? (rows(i).length + 1) * 35 : x.kind === "rule" ? 17 : long * (x.kind === "heading" ? 26 : 22));
  }, 0);
  const tall = (g: { key: number; list: number[] }) => { const h = known.get(g.key); return h === undefined ? `calc(${guess(g.list)}px * var(--k))` : `${h}px`; };
  let watch: IntersectionObserver | undefined;
  function moved(all: IntersectionObserverEntry[]) {
    const page = frame.page.getBoundingClientRect(), next = new Set(near), came: { el: HTMLElement; was: number }[] = [];
    if (!page.height) return; // the tab is hidden
    for (const e of all) {
      const el = e.target as HTMLElement, key = +el.dataset.group!;
      if (e.isIntersecting) { if (!next.has(key)) { next.add(key); came.push({ el, was: el.getBoundingClientRect().bottom <= page.top + 1 ? el.offsetHeight : -1 }); } }
      else if (next.has(key) && el.offsetHeight) { known.set(key, el.getBoundingClientRect().height); next.delete(key); }
    }
    near = next;
    flushSync();
    // What is above the screen may be taller than its guess: what is being read stays where it is.
    const more = came.reduce((n, c) => n + (c.was < 0 ? 0 : c.el.offsetHeight - c.was), 0);
    if (more) frame.page.scrollTop += more;
  }
  const follows = (el: HTMLElement) => { watch?.observe(el); return () => watch?.unobserve(el); };
  const hits = $derived.by(() => { const q = text.toLowerCase(); return q ? b.flatMap((x, i) => (x.text.toLowerCase().includes(q) ? [i] : [])) : []; });
  const now = $derived(hits.length ? hits[Math.min(at, hits.length - 1)] : -1);
  $effect(() => { text; at = 0; });
  $effect(() => { if (now >= 0) reveal(now); });
  onMount(() => {
    const seen = new ResizeObserver(() => { if (root.clientWidth && root.clientWidth !== wide) { wide = root.clientWidth; known = new Map(); } frame.resized(); });
    seen.observe(root);
    if (groups.length > 3) {
      watch = new IntersectionObserver(moved, { root: frame.page.contains(root) ? frame.page : null, rootMargin: `${NEAR}px 0px` });
      root.querySelectorAll(".group").forEach((el) => watch!.observe(el));
    }
    return () => { seen.disconnect(); watch?.disconnect(); };
  });

  function reveal(i: number) {
    const s = new Set([...closed].filter((c) => !(c < i && doc.last[c] >= i)));
    if (s.size !== closed.size) closed = s;
    const key = Math.floor(i / GROUP);
    if (!near.has(key)) near = new Set(near).add(key);
    queueMicrotask(() => {
      flushSync();
      const r = root.querySelector(`[data-i="${i}"]`)?.getBoundingClientRect(), p = frame.page.getBoundingClientRect();
      if (r && (r.top < p.top + 80 || r.bottom > p.bottom - 60)) frame.page.scrollTop += r.top - p.top - p.height / 3;
    });
  }
  const flip = (i: number) => { const s = new Set(closed); if (!s.delete(i)) s.add(i); closed = s; };
  const rows = (i: number) => { const out: number[] = []; while (b[++i]?.kind === "tr") out.push(i); return out; };
  function follow(href: string) {
    if (!getSelection()?.isCollapsed) return;
    if (outside(href)) return void ask("open", href);
    const name = decodeURIComponent(href.slice(1)), i = b.findIndex((x) => x.kind === "heading" && anchor(x.text) === name);
    if (i >= 0) reveal(i);
  }
  const gap = (i: number) => {
    const x = b[i], p = b[i - 1];
    if (!p) return 0;
    if (x.kind === "heading") return x.level < 3 ? 28 : 20;
    return x.indent && p.indent && x.mark ? 4 : 12;
  };
  const copy = (i: number) => { void copyText(b[i].text); copied = i; setTimeout(() => { if (copied === i) copied = -1; }, 1500); };

  export function search() { searching = true; }
  /** As printed, with everything under a closed heading. */
  export const lines = (from: number, to: number) => source.slice(b[from].from, b[closed.has(to) ? doc.last[to] : to].to + 1).join("\n");
  export const size = () => b.length;
</script>

{#snippet run(list: Bit[])}{#each list as x}{#if x.href && (outside(x.href) || x.href[0] === "#")}<button class="link {x.css}" title={x.href} onclick={() => follow(x.href!)}>{x.text}</button>{:else if x.href}<span class="path {x.css}" title={x.href}>{x.text}</span>{:else if x.css}<span class={x.css}>{x.text}</span>{:else}{x.text}{/if}{/each}{/snippet}

{#snippet block(x: Block, i: number)}
  {#if x.kind === "code" || x.kind === "meta"}<div class="box" class:meta={x.kind === "meta"}><pre>{x.text}</pre><span class="lang ui">{x.lang}<button onclick={() => copy(i)}>{copied === i ? "Copied" : "Copy"}</button></span></div>
  {:else if x.kind === "rule"}<hr />
  {:else if x.kind === "table"}
    <div class="wide"><table>
      <thead><tr data-i={i} class:now={i === now}>{#each x.cells as c, k}<th style:text-align={x.align[k]}>{@render run(c)}</th>{/each}</tr></thead>
      <tbody>{#each rows(i) as r (r)}<tr data-i={r} class:now={r === now}>{#each b[r].cells as c, k}<td style:text-align={x.align[k]}>{@render run(c)}</td>{/each}</tr>{/each}</tbody>
    </table></div>
  {:else}{@render run(x.bits)}{/if}
{/snippet}

<div class="doc" bind:this={root}>
  {#if searching}
    <Bar bind:value={text} label="search" close={() => { searching = false; text = ""; leave(); }}
      onkey={(e) => { const d = e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : e.key === "ArrowDown" || e.key === "Enter" ? 1 : 0; if (d && hits.length) at = (at + d + hits.length) % hits.length; return !!d; }}>
      {#if text}<span>{hits.length ? `${count(Math.min(at, hits.length - 1) + 1)} of ${plural(hits.length, "match", "matches")}` : "No matches"}</span>{/if}
    </Bar>
  {/if}
  {#each groups as g (g.key)}<div class="group" data-group={g.key} style:height={near.has(g.key) ? undefined : tall(g)} {@attach follows}>{#if near.has(g.key)}{#each g.list as i (i)}
    {@const x = b[i]}
    <div class="{x.kind} h{x.level}" class:quote={x.quote} class:now={i === now && x.kind !== "table"} data-i={x.kind === "table" ? undefined : i} role={x.kind === "heading" ? "heading" : undefined} aria-level={x.level || undefined}
      style:margin-top="calc({gap(i)}px * var(--k))" style:margin-left="calc({x.indent * 24}px * var(--k))">
      {#if doc.last[i] > i}<button class="twist" aria-label={closed.has(i) ? "Open" : "Close"} onclick={() => flip(i)}>{closed.has(i) ? "▸" : "▾"}</button>{/if}{#if x.mark}<span class="mark">{x.mark}</span>{/if}{@render block(x, i)}{#if closed.has(i)}<button class="inside" onclick={() => flip(i)}>{plural(b[doc.last[i]].to - x.to, "line")}</button>{/if}
    </div>
  {/each}{/if}</div>{/each}
</div>

<style>
  .doc { max-width: calc(720px * var(--k)); padding: 4px 0 8px; font: 400 calc(14px * var(--k)) / calc(22px * var(--k)) var(--ui); letter-spacing: 0; color: var(--body); overflow-wrap: anywhere; }
  .group { contain: layout style; } .group > [data-i], .group > .table { position: relative; }
  .text { white-space: pre-line; }
  .heading { color: var(--text); font-weight: 500; }
  .h1 { font-size: calc(22px * var(--k)); line-height: calc(30px * var(--k)); }
  .h2 { font-size: calc(18px * var(--k)); line-height: calc(26px * var(--k)); }
  .h3 { font-size: calc(15px * var(--k)); }
  .h5, .h6 { color: var(--sec); }
  .quote { color: var(--sec); border-left: 2px solid var(--line); padding-left: 14px; }
  .mark { position: absolute; right: 100%; margin-right: calc(8px * var(--k)); white-space: nowrap; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .twist { position: absolute; right: 100%; width: calc(18px * var(--k)); font-size: calc(12px * var(--k)); color: var(--muted); opacity: 0; user-select: none; -webkit-user-select: none; }
  .heading:hover .twist, .twist:focus-visible, .twist[aria-label="Open"] { opacity: 1; }
  .inside { margin-left: 10px; font-size: calc(12px * var(--k)); font-weight: 400; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .twist:hover, .inside:hover { color: var(--text); }
  .now { background: var(--selbg); border-radius: 3px; }
  .link { display: inline; font: inherit; text-align: inherit; color: var(--accent); cursor: pointer; user-select: text; -webkit-user-select: text; }
  .link:hover { text-decoration: underline; text-underline-offset: 3px; }
  .path { color: var(--text); } /* a file: shown, not opened */
  .strong { font-weight: 500; color: var(--text); }
  .link.strong { color: var(--accent); }
  .em { color: var(--text); }
  .del { text-decoration: line-through; }
  .image { color: var(--muted); }
  .tick { font-family: var(--mono); font-size: 0.92em; background: var(--l1); border-radius: 3px; padding: 1px 4px; color: var(--text); }
  .box { position: relative; background: var(--l1); border-radius: 4px; }
  pre { margin: 0; padding: 12px 14px; overflow-x: auto; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); white-space: pre; }
  .meta pre { color: var(--muted); white-space: pre-wrap; }
  .lang { position: absolute; right: 12px; top: 8px; display: flex; gap: 12px; padding-left: 8px; background: var(--l1); user-select: none; -webkit-user-select: none; opacity: 0; }
  .box:hover .lang, .lang:focus-within { opacity: 1; }
  .lang button { color: var(--text); }
  hr { border: 0; border-top: 1px solid var(--line); margin: calc(8px * var(--k)) 0; }
  .wide { overflow-x: auto; }
  table { border-collapse: collapse; overflow-wrap: normal; }
  th, td { text-align: left; vertical-align: top; padding: 6px 20px 6px 0; border-bottom: 1px solid var(--line); min-width: 60px; }
  th { font-weight: 500; color: var(--muted); }
</style>
