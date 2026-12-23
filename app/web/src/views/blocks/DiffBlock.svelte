<script lang="ts">
  import Part from "./Part.svelte";
  // Reusable diff block for unified diffs, test assertion diffs, and run-to-run diffs.
  export interface DiffLine {
    line: number;
    kind: "add" | "del" | "hunk" | "ctx";
    text: string;
  }

  let { lines, rowIndex }: { lines: DiffLine[]; rowIndex?: (line: number) => number } = $props();
</script>

<div class="diffblock">
  <Part items={lines}>
    {#snippet item(d)}<div class="dl {d.kind}" data-i={rowIndex?.(d.line)}>{d.text}</div>{/snippet}
  </Part>
</div>

<style>
  .diffblock { font-family: var(--mono); line-height: var(--row, calc(20px * var(--k))); margin: 4px 0 8px; }
  .dl { white-space: pre-wrap; overflow-wrap: anywhere; padding: 0 4px; border-radius: 2px; }
  .dl.add { color: var(--ansi-2); background: var(--l1); }
  .dl.del { color: var(--err); }
  .dl.hunk { color: var(--muted); margin-top: 4px; font-family: var(--ui); font-size: calc(12px * var(--k)); }
  .dl.ctx { color: var(--sec); }
</style>
