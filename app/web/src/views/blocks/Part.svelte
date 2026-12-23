<script lang="ts" generics="T">
  // The first part of a list that may be very long, and a button for more: drawing tens of thousands of rows at once
  // holds the page.
  import type { Snippet } from "svelte";
  import { count } from "../../format";
  let { items, item, step = 300 }: { items: readonly T[]; item: Snippet<[T]>; step?: number } = $props();
  let more = $state(0);
  const shown = $derived(step + more), left = $derived(items.length - shown);
</script>

{#each left > 0 ? items.slice(0, shown) : items as x, i (i)}{@render item(x)}{/each}
{#if left > 0}<button class="more ui" onclick={() => (more += step * 2)}>Show {count(Math.min(left, step * 2))} more · {count(left)} not shown yet</button>{/if}

<style>
  .more { display: block; padding: 4px 0; color: var(--text); }
  .more:hover { text-decoration: underline; text-underline-offset: 3px; }
</style>
