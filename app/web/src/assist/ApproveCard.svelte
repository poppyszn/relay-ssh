<script lang="ts">
  // What the assistant wants to do, for a yes or a no. Production and shells Relay can't place need a longer
  // key press. A key that was already on its way when the question came answers nothing.
  import { untrack } from "svelte";
  import { rise } from "../motion";
  import type { Session } from "../session/session.svelte";
  import type { Ask } from "./assist.svelte";
  import Effect from "./Effect.svelte";
  let { ask: a, take, session }: { ask: Ask; take: boolean; session?: Session } = $props();

  const born = performance.now();
  let editing = $state(false), text = $state(untrack(() => a.command ?? "")), hint = $state(""), card: HTMLElement;
  $effect(() => { if (take && card) card.focus({ preventScroll: true }); });
  const keysFor = $derived(a.strict ? "⌘⇧↵" : "⌘↵");
  const yes = () => { if (text.trim() || !a.command) a.answer({ yes: true, command: a.command && text.trim() }); };
  const edit = () => { editing = true; };
  function onkeydown(e: KeyboardEvent) {
    const own = editing && (e.target as Element).tagName === "TEXTAREA";
    if (e.key === "Enter" && e.metaKey) {
      if (a.strict && !e.shiftKey) hint = `This needs ${keysFor}`;
      else if (performance.now() - born > 600 && !e.repeat) yes();
    } else if (e.key === "Escape") { if (own) { editing = false; text = a.command!; card.focus(); } else if (performance.now() - born > 600) a.answer({ yes: false }); }
    else if (e.key.toLowerCase() === "e" && a.command && !editing && !e.metaKey && !e.ctrlKey && !e.altKey) edit();
    else { if (!own && e.key.length === 1) hint = ""; return; }
    e.preventDefault(); e.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="card" role="alertdialog" aria-label={`Needs approval: ${a.why}`} tabindex="0" bind:this={card} {onkeydown} {@attach rise}>
  <div class="why" class:warn={a.warn}><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="6" cy="6" r="5" /><path d="M6 3.2v3.4M6 8.4v.4" stroke-linecap="round" /></svg>Needs approval · {a.why}</div>
  {#if a.command && session}<Effect {session} command={text} production={a.warn} />{/if}
  <div class="ui">{a.where}</div>
  {#if a.about}<p>{a.about}</p>{/if}
  {#if editing}<textarea bind:value={text} rows={Math.min(8, text.split("\n").length + 1)} spellcheck="false" aria-label="Command" {@attach (el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }}></textarea>
  {:else if a.command}<pre><i>$</i> {text}</pre>{/if}
  {#if a.changes?.length}
    <dl>{#each a.changes as [label, from, to], i (i)}<dt>{label}</dt><dd>{#if from}<s>{from}</s> {/if}<span>{to || "nothing"}</span></dd>{/each}</dl>
  {/if}
  <div class="row">
    <button class="b primary" onclick={yes}>{a.action} <kbd>{keysFor}</kbd></button>
    {#if a.command && !editing}<button class="b" onclick={edit}>Edit <kbd>E</kbd></button>{/if}
    <button class="b" onclick={() => a.answer({ yes: false })}>{a.action === "Share" ? "Don't share" : "Reject"} <kbd>Esc</kbd></button>
  </div>
  {#if hint}<div class="ui" role="status">{hint}</div>{/if}
</div>

<style>
  .card { display: flex; flex-direction: column; gap: 6px; outline: none; }
  .card:focus { outline: none; }
  .card:focus .why { text-decoration: underline; text-decoration-color: var(--accent); text-underline-offset: 4px; text-decoration-thickness: 2px; }
  .why { display: flex; align-items: center; gap: 8px; color: var(--text); font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); } .why svg { flex: none; } .warn { color: var(--warn); }
  p { margin: 0; overflow-wrap: anywhere; }
  pre, textarea, dl { all: unset; box-sizing: border-box; display: block; background: var(--bg); border-radius: 4px; padding: 8px 12px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 40vh; overflow-y: auto; user-select: text; -webkit-user-select: text; }
  textarea:focus { outline: 1px solid var(--accent); }
  i { font-style: normal; color: var(--muted); }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 12px; font-size: calc(12px * var(--k)); line-height: calc(18px * var(--k)); }
  dt { color: var(--muted); font-family: var(--ui); } dd { margin: 0; } s { color: var(--muted); }
  .row { margin-top: 4px; }
</style>
