<script lang="ts">
  let { lines }: { lines: string[] } = $props();
  const MAX = 400;
  let all = $state(false);
</script>

<div class="diff">
  {#each all ? lines : lines.slice(0, MAX) as l, i (i)}
    {#if l[0] === "@"}<div class="gap">⋯</div>
    {:else}<div class:plus={l[0] === "+"} class:minus={l[0] === "-"}><span class="sign">{l[0] === "-" ? "−" : l[0] === "+" ? "+" : " "}</span>{l.slice(1) || " "}</div>{/if}
  {/each}
  {#if !all && lines.length > MAX}<button onclick={() => (all = true)}>Show {lines.length - MAX} more lines</button>{/if}
</div>

<style>
  .diff { background: var(--l1); border-radius: 6px; padding: 8px 0; overflow-x: auto; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--body); }
  .diff > div { width: max-content; min-width: 100%; padding: 0 14px 0 30px; white-space: pre; position: relative; }
  .sign { position: absolute; left: 14px; user-select: none; -webkit-user-select: none; }
  .plus { color: var(--text); background: color-mix(in srgb, var(--ansi-2) 14%, transparent); } .plus .sign { color: var(--ansi-2); }
  .minus { color: var(--sec); background: color-mix(in srgb, var(--err) 12%, transparent); } .minus .sign { color: var(--err); }
  .gap { color: var(--muted); } button { padding: 4px 14px; color: var(--text); }
</style>
