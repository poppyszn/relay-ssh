<script lang="ts">
  import type { Snippet } from "svelte";
  import { app } from "../app.svelte";
  import { dialog } from "../motion";
  let { title, note = "", action, keys, confirm, children, more, close = "Cancel", back, wide = false, off = false }:
    { title: string; note?: string; action: string; keys: string; confirm: () => void; children: Snippet; more?: Snippet; close?: string; back?: () => void; wide?: boolean; off?: boolean } = $props();

  let box: HTMLElement;
  $effect(() => box.querySelector<HTMLElement>(".cancel")!.focus()); // Return must not stop anything by accident
  // Moving on to another step takes the focused field away, and the keyboard must not leave with it.
  $effect(() => { void [title, action, off]; if (!box.contains(document.activeElement)) box.querySelector<HTMLElement>(".cancel")!.focus(); });

  // "↵" alone counts only in a field: on a button it presses that button.
  const isKey = (e: KeyboardEvent) => !!action && e.metaKey === keys.includes("⌘") && e.shiftKey === keys.includes("⇧") && e.key === (keys.includes("↵") ? "Enter" : "Backspace") && (keys !== "↵" || (e.target as Element).matches("input"));
  function onkeydown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); app.dismiss(); }
    else if (isKey(e)) { e.preventDefault(); if (!off) confirm(); }
    else if (back && e.metaKey && e.key === "[") { e.preventDefault(); back(); }
    else if (e.key === "Tab") {
      e.preventDefault();
      const all = [...box.querySelectorAll<HTMLElement>("button:not(:disabled), input, select")];
      all[(all.indexOf(document.activeElement as HTMLElement) + (e.shiftKey ? all.length - 1 : 1)) % all.length].focus();
    }
  }
</script>

<div class="veil" role="presentation" {@attach dialog}>
  <div class="dialog" class:wide role="alertdialog" aria-modal="true" aria-label={title} tabindex="-1" bind:this={box} {onkeydown}>
    <h2>{title}</h2>
    {#if note}<div class="ui note">{note}</div>{/if}
    {@render children()}
    <div class="row">
      {#if action}<button class="b primary" disabled={off} onclick={confirm}>{action} <kbd>{keys}</kbd></button>{/if}
      {@render more?.()}
      {#if back}<button class="b" onclick={back}>Back <kbd>⌘[</kbd></button>{/if}
      <button class="b cancel" onclick={() => app.dismiss()}>{close} <kbd>Esc</kbd></button>
    </div>
  </div>
</div>

<style>
  .veil { position: fixed; inset: 0; display: grid; place-items: center; z-index: 20; }
  .dialog { width: 500px; max-width: calc(100% - 48px); max-height: calc(100vh - 48px); background: var(--l2); border-radius: 8px; box-shadow: 0 16px 48px var(--shadow); padding: 24px; display: flex; flex-direction: column; gap: 8px; outline: none; }
  .wide { width: 620px; }
  .note { margin-top: -6px; }
  button:disabled { opacity: 0.5; }
  h2 { font-weight: 500 !important; }
  .row { margin-top: 8px; }
</style>
