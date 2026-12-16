<script lang="ts">
  // The line above a view while it is being filtered, searched or sorted.
  import type { Snippet } from "svelte";
  let { value = $bindable(), label, close, onkey, children }: { value: string; label: string; close: () => void; onkey?: (e: KeyboardEvent) => boolean; children?: Snippet } = $props();
  let input: HTMLInputElement;
  $effect(() => input.focus());
  function onkeydown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (onkey?.(e)) e.preventDefault();
  }
</script>

<div class="bar ui">
  <label><span aria-hidden="true">/</span><input bind:this={input} bind:value {onkeydown} aria-label={label} placeholder={label} spellcheck="false" autocomplete="off" /></label>
  {@render children?.()}
  <button onclick={close}>Clear <kbd>Esc</kbd></button>
</div>
