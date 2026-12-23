<script lang="ts">
  // Reusable key-value grid for service state, headers, inspect output, and metadata.
  import { copyText } from "../../control";
  import Part from "./Part.svelte";
  import SpanLine from "./SpanLine.svelte";
  import type { Token } from "../read/tokens";

  export interface KVItem {
    key: string;
    value: string;
    line: number;
    tokens?: Token[];
    copyable?: boolean;
  }

  let { items, rowIndex }: { items: KVItem[]; rowIndex?: (line: number) => number } = $props();
  let copied = $state(-1);
  function copy(item: KVItem) {
    void copyText(item.value);
    copied = item.line;
    window.setTimeout(() => { if (copied === item.line) copied = -1; }, 1200);
  }
</script>

<dl class="kv">
  <Part {items}>{#snippet item(item)}
    <div class="kvrow" data-i={rowIndex?.(item.line)}>
      <dt class="k">{item.key}</dt>
      <dd class="v">
        <SpanLine text={item.value} tokens={item.tokens} />
        {#if item.copyable}
          <button class="cp ui" onclick={() => copy(item)}>{copied === item.line ? "Copied" : "Copy"}</button>
        {/if}
      </dd>
    </div>
  {/snippet}</Part>
</dl>

<style>
  .kv { margin: 4px 0 10px; display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 16px; row-gap: 2px; }
  .kvrow { display: contents; }
  .k { color: var(--muted); font-family: var(--mono); white-space: pre; }
  .v { margin: 0; color: var(--body); display: flex; align-items: baseline; gap: 10px; min-width: 0; }
  .cp { flex: none; color: var(--muted); cursor: pointer; }
  .cp:hover, .cp:focus-visible { color: var(--text); }
</style>
