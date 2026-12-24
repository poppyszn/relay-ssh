<script lang="ts">
  // The field a tab's name turns into while it is changed. Left empty, the tab names itself again.
  import { app, label } from "../app.svelte";
  import type { Session } from "../session/session.svelte";
  let { session: s }: { session: Session } = $props();
  let done = false;
  const end = (keep: boolean, i: HTMLInputElement) => { if (done) return; done = true; if (keep) app.rename(i.value); else app.renaming = undefined; };
</script>

<input aria-label="Name of the tab" value={s.title || label(s, true).name} spellcheck="false" autocomplete="off" maxlength="60"
  {@attach (i) => { i.focus(); i.select(); }} onpointerdown={(e) => e.stopPropagation()} onblur={(e) => end(true, e.currentTarget)}
  onkeydown={(e) => { e.stopPropagation(); if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); end(e.key === "Enter", e.currentTarget); s.focus(); } }} />

<style>
  input { all: unset; box-sizing: border-box; width: 160px; min-width: 0; padding: 2px 6px; border-radius: 4px; background: var(--l1); outline: 1px solid var(--accent); color: var(--text); font: 400 12px/18px var(--ui); user-select: text; -webkit-user-select: text; --wails-draggable: no-drag; }
</style>
