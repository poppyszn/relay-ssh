<script lang="ts">
  // Reusable folding group with left-margin twist arrow, matching Log, JSON and Terraform views.
  import type { Snippet } from "svelte";
  import { plural } from "../../format";

  let { title, count: n, open = $bindable(true), tone = "neutral", ontoggle, children }: {
    title: string;
    count: number;
    open?: boolean;
    tone?: "ok" | "warn" | "err" | "skip" | "neutral";
    ontoggle?: (open: boolean) => void;
    children: Snippet;
  } = $props();
</script>

<section class="group">
  <button class="ghead ui {tone}" aria-expanded={open} onclick={() => { open = !open; ontoggle?.(open); }}>
    <span class="twist" aria-hidden="true">{open ? "▾" : "▸"}</span>
    <span class="gname">{title}</span>
    {#if !open}<span class="meta">{plural(n, "line")}</span>{/if}
  </button>
  {#if open}
    <div class="body">{@render children()}</div>
  {/if}
</section>

<style>
  .group { margin: 10px 0; }
  .ghead { position: relative; display: flex; align-items: baseline; gap: 10px; width: 100%; text-align: left; padding: 2px 0; cursor: pointer; font: 500 calc(12px * var(--k)) / var(--row, calc(20px * var(--k))) var(--ui); color: var(--sec); }
  .ghead:hover { color: var(--text); }
  .ghead.err .gname { color: var(--err); }
  .ghead.warn .gname { color: var(--warn); }
  .ghead.ok .gname { color: var(--ansi-2); }
  .twist { position: absolute; left: -16px; width: 14px; color: var(--muted); font-family: var(--mono); }
  .gname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { color: var(--muted); font-weight: 400; flex: none; }
  .body { margin-top: 2px; }
</style>
