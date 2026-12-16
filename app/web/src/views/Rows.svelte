<script lang="ts" module>
  /** What a view needs to know about the page it sits in. */
  export interface Frame { page: HTMLElement; cw: number; ch: number; cols: number; resized: () => void }
</script>

<script lang="ts">
  // Draws only the rows near the screen. Heights come from the text's length, so nothing has to be measured.
  import { onMount, type Snippet } from "svelte";
  let { n, unit, lines, frame, row }: { n: number; unit: number; lines?: (i: number) => number; frame: Frame; row: Snippet<[number]> } = $props();

  let box: HTMLElement;
  let top = $state(0), bottom = $state(0);
  const tops = $derived.by(() => {
    if (!lines) return;
    const t = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) t[i + 1] = t[i] + lines(i);
    return t;
  });
  const height = $derived((tops ? tops[n] : n) * unit);
  const offset = (i: number) => (tops ? tops[i] : i) * unit;
  const at = (y: number) => {
    if (!tops) return Math.max(0, Math.min(n, Math.floor(y / unit)));
    let lo = 0, hi = n;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tops[m] * unit <= y) lo = m; else hi = m - 1; }
    return lo;
  };
  const from = $derived(Math.max(0, at(top) - 10)), to = $derived(Math.min(n, at(bottom) + 11));

  function look() {
    const b = box.getBoundingClientRect(), p = frame.page.getBoundingClientRect();
    if (!p.height) return; // the tab is hidden
    // Moved in steps, so scrolling by a pixel doesn't redraw anything.
    const step = unit * 5;
    top = Math.floor(Math.max(0, p.top - b.top) / step) * step;
    bottom = Math.ceil(Math.max(0, p.bottom - b.top) / step) * step;
  }
  onMount(() => {
    look();
    frame.page.addEventListener("scroll", look, { passive: true });
    const seen = new ResizeObserver(look);
    seen.observe(frame.page);
    return () => { frame.page.removeEventListener("scroll", look); seen.disconnect(); };
  });
  let before = -1;
  $effect(() => { if (height !== before) { before = height; frame.resized(); look(); } });

  /** Brings a row into view. */
  export function reveal(i: number) {
    const b = box.getBoundingClientRect(), p = frame.page.getBoundingClientRect(), y = b.top + offset(i);
    if (y < p.top + 80 || y > p.bottom - 60) frame.page.scrollTop += y - p.top - p.height / 2;
    look();
  }
</script>

<div bind:this={box} style:height="{height}px">
  <div style:transform="translateY({offset(from)}px)">
    {#each { length: to - from } as _, k (from + k)}{@render row(from + k)}{/each}
  </div>
</div>
