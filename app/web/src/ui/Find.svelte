<script lang="ts">
  import { untrack } from "svelte";
  import { app } from "../app.svelte";
  import { fromTop } from "../motion";
  import { count } from "../format";
  import type { Session } from "../session/session.svelte";
  let { session: s, top }: { session: Session; top: number } = $props();

  let text = $state(""), matchCase = $state(false), regex = $state(false), input: HTMLInputElement;
  $effect(() => { input.focus(); });
  $effect(() => {
    const q = { text, matchCase, regex }; void s.finder; // a conversation that begins or ends is searched instead
    const t = setTimeout(() => untrack(() => s.find(q)), 80); // a full tab takes a moment to search
    return () => clearTimeout(t);
  });
  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); app.stopFinding(); }
    else if (e.key === "Enter" && e.target === input) { e.preventDefault(); s.step(e.shiftKey ? 1 : -1); }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="float find" style:top="{top + 12}px" role="search" {onkeydown} {@attach fromTop}>
  <div class="line">
    <input bind:this={input} bind:value={text} aria-label="Find in session" placeholder="Find" spellcheck="false" autocomplete="off" />
    <span class="ui" aria-live="polite">{text ? (s.found.of ? `${count(s.found.at + 1)} of ${count(s.found.of)}` : "No matches") : ""}</span>
    <button class="b" aria-label="Previous match" onclick={() => s.step(-1)}>↑</button>
    <button class="b" aria-label="Next match" onclick={() => s.step(1)}>↓</button>
  </div>
  <div class="ui line">
    <label><input type="checkbox" bind:checked={matchCase} /> Match case</label>
    <label><input type="checkbox" bind:checked={regex} /> Regular expression</label>
    <span class="end">Esc to close</span>
  </div>
</div>

<style>
  .find { position: absolute; right: 24px; top: 12px; width: 460px; max-width: calc(100% - 48px); z-index: 4; }
  .line { display: flex; gap: 12px; align-items: center; }
  .line.ui { gap: 16px; margin-top: 8px; }
  input:not([type]) { all: unset; flex: 1; min-width: 0; background: var(--bg); border-radius: 4px; padding: 4px 8px; color: var(--text); user-select: text; -webkit-user-select: text; }
  label { display: flex; gap: 6px; align-items: center; }
  .end { margin-left: auto; }
</style>
