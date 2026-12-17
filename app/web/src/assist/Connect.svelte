<script lang="ts">
  // Before the first message: which agent it is, what it will see and do, and a yes.
  import { onMount } from "svelte";
  import { app } from "../app.svelte";
  import Mark from "../agent/Mark.svelte";
  import { rise } from "../motion";
  import type { Session } from "../session/session.svelte";
  import { agents } from "../agent/agents";
  import { helpers, settings } from "../settings.svelte";
  import { here, look, usable } from "./found.svelte";
  import ModelPick from "./ModelPick.svelte";
  let { session: s }: { session: Session } = $props();

  const INSTALL = "brew install --cask claude-code";
  let box: HTMLElement;
  const found = $derived(helpers.filter((h) => here.agents?.[h])), ready = $derived(found.filter(usable));
  onMount(() => void look(true));
  $effect(() => { if (here.agents && (document.activeElement === document.body || document.activeElement?.closest(".side"))) queueMicrotask(() => box?.querySelector<HTMLElement>("[data-main]")?.focus()); });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="connect" bind:this={box} role="group" aria-label="Connect an assistant" onkeydown={(e) => { if (e.key === "Escape") { e.preventDefault(); s.focus(); } }}>
  <b>Connect an assistant</b>
  <p>Ask about what is on screen, and have commands run in your tab. Relay uses an agent you already have, with your own sign-in and plan.</p>

  {#if !here.agents}<div class="ui" role="status">Looking for agents…</div>
  {:else if found.length}
    {#each found as h (h)}{@const a = here.agents[h]!}
      <div class="step" {@attach rise}><span class="name"><Mark of={h} />{agents[h].name} {#if !a.old}<span class="on">found</span>{/if}</span><code>{a.path}</code>
        {#if a.old}<span>Version {a.old} can't be kept to Relay's tools. Run <code class="in">{agents[h].runs} update</code> in a tab, and check again.</span>
        {:else}<div class="row pick"><button class="b" data-main={h === ready[0] || undefined} onclick={() => app.enlist(h)}>Connect {agents[h].name}</button><span class="ui"><ModelPick of={h} whose={agents[h].name} /></span></div>{/if}</div>
    {/each}
    <dl>
      <dt>It sees</dt><dd>The tab you ask from: its folder, the last command and its output. You can review that before each message.</dd>
      <dt>It runs on its own</dt><dd>{settings.readAsk ? "Nothing. Every command asks first." : "Commands on this Mac that only read."} It can also change how Relay looks, with Undo.</dd>
      <dt>It asks first</dt><dd>For everything else, and for every command on production.</dd>
      <dt>It never gets</dt><dd>Your vault, or a password you type.</dd>
    </dl>
    {#if !ready.length}<div class="row"><button class="b" data-main onclick={() => void look(true)}>Check again</button></div>{/if}
    <div class="ui">You can change or disconnect it in Settings → Assistant.</div>
  {:else}
    <div class="step" {@attach rise}><span class="name">Your shell finds neither Claude Code nor Antigravity</span><code>{INSTALL}</code></div>
    <p>Install one of them, run <code>claude</code> or <code>agy</code> in a tab once to sign in, and check again.</p>
    <div class="row">{#if !s.remote && !s.occupied}<button class="b" onclick={() => { s.insert(INSTALL); s.focus(); }}>Put it in my prompt</button>{/if}<button class="b" data-main onclick={() => void look(true)}>Check again</button></div>
  {/if}
</div>

<style>
  .connect { flex: 1; min-height: 0; overflow: hidden auto; padding: 10px 16px 16px; display: flex; flex-direction: column; gap: 14px; }
  b, .name { font-weight: 500; color: var(--text); } p { margin: 0; }
  .step { display: flex; flex-direction: column; gap: 4px; } .on { color: var(--accent); font-weight: 400; }
  code { font: 400 calc(12px * var(--k)) / calc(17px * var(--k)) var(--mono); overflow-wrap: anywhere; } .step code { background: var(--bg); border-radius: 4px; padding: 6px 10px; user-select: text; -webkit-user-select: text; }
  dl { margin: 0; } dt { color: var(--text); } dd { margin: 2px 0 10px; } dd:last-child { margin-bottom: 0; }
  .step .in { padding: 1px 5px; } .step .row { margin-top: 6px; align-items: center; }
  .connect :global(select) { all: unset; box-sizing: border-box; background: var(--bg); background-size: 4px 4px; background-repeat: no-repeat; background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(-45deg, transparent 50%, var(--muted) 50%); background-position: right 14px center, right 10px center; color: var(--text); border-radius: 4px; padding: 5px 26px 5px 10px; ; max-width: 170px; text-overflow: ellipsis; } .connect :global(select:focus-visible) { outline: 1px solid var(--accent); }
  .row { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
