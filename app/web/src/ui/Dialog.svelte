<script lang="ts">
  import type { Snippet } from "svelte";
  import { app } from "../app.svelte";
  let { title, action, keys, confirm, children, wide = false, off = false }: { title: string; action: string; keys: string; confirm: () => void; children: Snippet; wide?: boolean; off?: boolean } = $props();

  let box: HTMLElement;
  $effect(() => box.querySelector<HTMLElement>(".cancel")!.focus()); // Return must not stop anything by accident

  function onkeydown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); app.dismiss(); }
    else if (e.metaKey && e.key === (keys === "⌘↵" ? "Enter" : "Backspace")) { e.preventDefault(); confirm(); }
    else if (e.key === "Tab") {
      e.preventDefault();
      const all = [...box.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
      all[(all.indexOf(document.activeElement as HTMLElement) + (e.shiftKey ? all.length - 1 : 1)) % all.length].focus();
    }
  }
</script>

<div class="veil" role="presentation">
  <div class="dialog" class:wide role="alertdialog" aria-modal="true" aria-label={title} tabindex="-1" bind:this={box} {onkeydown}>
    <h2>{title}</h2>
    {@render children()}
    <div class="row">
      <button class="b primary" disabled={off} onclick={confirm}>{action} <kbd>{keys}</kbd></button>
      <button class="b cancel" onclick={() => app.dismiss()}>Cancel <kbd>Esc</kbd></button>
    </div>
  </div>
</div>

<style>
  .veil { position: fixed; inset: 0; display: grid; place-items: center; z-index: 20; }
  .dialog { width: 500px; max-width: calc(100% - 48px); background: var(--l2); border-radius: 8px; box-shadow: 0 16px 48px var(--shadow); padding: 24px; display: flex; flex-direction: column; gap: 8px; outline: none; }
  .wide { width: 620px; }
  button:disabled { opacity: 0.5; }
  h2 { font-weight: 500 !important; }
  .row { margin-top: 8px; }
</style>
