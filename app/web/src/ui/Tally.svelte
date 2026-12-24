<script lang="ts">
  // What a running command has printed so far, in a few words. The errors are a press away.
  import type { Session } from "../session/session.svelte";
  let { session: s }: { session: Session } = $props();
</script>

{#each s.facts as f (f.key)}<span>{" · "}</span><span class={f.tone}>{#if f.jump}<button title="Show the next one" onclick={() => s.nextError()}>{f.text}</button>{:else}{f.text}{/if}</span>{/each}

<style>
  span { white-space: pre; }
  .err, .err button { color: var(--err); } .warn { color: var(--warn); } .ok { color: var(--ansi-2); }
  button { font: inherit; } button:hover, button:focus-visible { text-decoration: underline; text-underline-offset: 3px; }
</style>
