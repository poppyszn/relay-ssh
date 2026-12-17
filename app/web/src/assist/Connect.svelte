<script lang="ts">
  // Before the first message: which agent it is, what it will see and do, and a yes.
  import { onMount } from "svelte";
  import Mark from "../agent/Mark.svelte";
  import { ask } from "../control";
  import { rise } from "../motion";
  import type { Session } from "../session/session.svelte";
  import { change, models, settings } from "../settings.svelte";
  import { WHO } from "./assist.svelte";
  let { session: s }: { session: Session } = $props();

  const INSTALL = "brew install --cask claude-code";
  let found: string | undefined = $state(), main: HTMLButtonElement | undefined = $state();
  const look = (again: boolean) => { found = undefined; void ask<string>("assist-found", again).then((p) => { found = p; }, () => { found = ""; }); };
  onMount(() => look(true));
  $effect(() => { if (found !== undefined && (document.activeElement === document.body || document.activeElement?.closest(".side"))) main?.focus(); });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="connect" role="group" aria-label="Connect an assistant" onkeydown={(e) => { if (e.key === "Escape") { e.preventDefault(); s.focus(); } }}>
  <b>Connect an assistant</b>
  <p>Ask about what is on screen, and have commands run in your tab. Relay uses the {WHO} you already have, with your own sign-in and plan.</p>

  {#if found === undefined}<div class="ui" role="status">Looking for {WHO}…</div>
  {:else if found}
    <div class="step" {@attach rise}><span class="name"><Mark of="claude" />{WHO} <span class="on">found</span></span><code>{found}</code></div>
    <dl>
      <dt>It sees</dt><dd>The tab you ask from: its folder, the last command and its output. You can review that before each message.</dd>
      <dt>It runs on its own</dt><dd>{settings.readAsk ? "Nothing. Every command asks first." : "Commands on this Mac that only read."} It can also change how Relay looks, with Undo.</dd>
      <dt>It asks first</dt><dd>For everything else, and for every command on production.</dd>
      <dt>It never gets</dt><dd>Your vault, or a password you type.</dd>
    </dl>
    <label class="ui pick">Model<select value={settings.model} aria-label="Model" onchange={(e) => change("model", e.currentTarget.value)}>{#each models as [id, name] (id)}<option value={id}>{name}</option>{/each}</select></label>
    <div class="row"><button class="b" bind:this={main} onclick={() => change("connected", true)}>Connect {WHO}</button></div>
    <div class="ui">You can disconnect it in Settings → Assistant.</div>
  {:else}
    <div class="step" {@attach rise}><span class="name">{WHO} isn't installed, or your shell doesn't find it</span><code>{INSTALL}</code></div>
    <p>Install it, run <code>claude</code> in a tab once to sign in, and check again.</p>
    <div class="row">{#if !s.remote && !s.occupied}<button class="b" onclick={() => { s.insert(INSTALL); s.focus(); }}>Put it in my prompt</button>{/if}<button class="b" bind:this={main} onclick={() => look(true)}>Check again</button></div>
  {/if}
</div>

<style>
  .connect { flex: 1; min-height: 0; overflow: hidden auto; padding: 10px 16px 16px; display: flex; flex-direction: column; gap: 14px; }
  b, .name { font-weight: 500; color: var(--text); } p { margin: 0; }
  .step { display: flex; flex-direction: column; gap: 4px; } .on { color: var(--accent); font-weight: 400; }
  code { font: 400 calc(12px * var(--k)) / calc(17px * var(--k)) var(--mono); overflow-wrap: anywhere; } .step code { background: var(--bg); border-radius: 4px; padding: 6px 10px; user-select: text; -webkit-user-select: text; }
  dl { margin: 0; } dt { color: var(--text); } dd { margin: 2px 0 10px; } dd:last-child { margin-bottom: 0; }
  select { all: unset; box-sizing: border-box; background: var(--bg); background-size: 4px 4px; background-repeat: no-repeat; background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(-45deg, transparent 50%, var(--muted) 50%); background-position: right 14px center, right 10px center; color: var(--text); border-radius: 4px; padding: 5px 26px 5px 10px; } select:focus-visible { outline: 1px solid var(--accent); }
  .pick { display: flex; align-items: center; gap: 10px; } .row { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
