<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../app.svelte";
  import { ask, copyText } from "../control";
  import { count, elapsed, plural } from "../format";
  import { isLight, settings } from "../settings.svelte";
  import type { Session } from "../session/session.svelte";

  let { session: s, active }: { session: Session; active: boolean } = $props();
  let page: HTMLElement;
  let always = $state(false), script = $state("");

  onMount(() => { void s.open(page); });
  $effect(() => s.setVisible(active));
  $effect(() => { isLight(); settings.scale; s.look(); });

  const e = $derived(s.ending);
  const at = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

  // Once the program has ended there is no shell to type to, so plain keys answer the panel.
  function keys(ev: KeyboardEvent) {
    if (!active || app.overlay || app.closing || app.quitting || app.finding) return;
    if (s.offer && ev.metaKey && ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); void s.turnOnBlocks(always); }
    if (s.phase !== "ended" || ev.metaKey || ev.ctrlKey) return;
    if (ev.key === "Enter" && !(ev.target as Element).closest("button")) { ev.preventDefault(); s.retry(); }
    if (ev.key === "Escape") s.stopRetrying();
  }
</script>

<svelte:window onkeydowncapture={keys} />

<div class="session" hidden={!active}>
  {#if s.plain && !s.full}
    <div class="ui plain">
      <b>Plain terminal</b><span>· shell integration is off for this session, so there are no blocks or views</span>
      {#if s.remote}<button onclick={() => s.turnOnBlocks(false)}>Turn on</button>{/if}
    </div>
  {/if}

  <div class="page" bind:this={page}>
    <div class="records"></div>
    <div class="live"><div class="host"></div></div>

    {#if s.offer}
      <div class="panel float" role="dialog" aria-label="Turn on blocks and views?">
        <h2>Turn on blocks and views for this session?</h2>
        <p>Relay will type one line into the shell on {s.name}. It marks where each command starts and ends, for this session only. Nothing is installed or saved on the server.</p>
        {#if script}<pre>{script}</pre>{/if}
        {#if s.target.kind === "ssh"}<label><input type="checkbox" bind:checked={always} /> Always turn on for {s.name}</label>{/if}
        <div class="row">
          <button class="b primary" onclick={() => s.turnOnBlocks(always)}>Turn on <kbd>⌘↵</kbd></button>
          {#if !script}<button class="b" onclick={async () => (script = (await ask<{ script: string }>("blocks")).script)}>Show what it runs</button>{/if}
          <button class="b" onclick={() => s.declineBlocks()}>Not for this session</button>
        </div>
      </div>
    {/if}

    {#if e}
      <div class="panel" role="status">
        {#if e.why === "exited"}
          <h2>The shell exited (code {e.code})</h2>
          <p>The session above is kept until you close the tab.</p>
        {:else if e.why === "failed"}
          <h2 class="fail">
            {#if !s.remote}The shell didn't start.{:else if e.message === "login"}Login failed for {s.name}.{:else if e.message === "reach"}Couldn't connect to {s.name}.{:else}{s.name} didn't start.{/if}
          </h2>
          <p>{e.message === "login" || e.message === "reach" ? "The message above is from ssh." : e.message}</p>
        {:else if e.why === "closed"}
          <h2>The session on {s.name} ended{e.code ? ` (code ${e.code})` : ""}</h2>
          <p>Everything above is kept until you close the tab.</p>
        {:else}
          <h2>Connection to {s.name} dropped at {at(e.at)}</h2>
          <p>{e.left ? `Reconnecting in ${e.left} s · attempt ${e.attempt} of 5. ` : ""}Everything above stays in this tab. Commands that were running on the server may have stopped.</p>
        {/if}
        <div class="row">
          <button class="b primary" onclick={() => s.retry()}>{!s.remote ? "Restart shell" : e.why === "failed" ? "Try again" : e.why === "dropped" && e.left ? "Reconnect now" : "Reconnect"} <kbd>↵</kbd></button>
          {#if e.why === "dropped" && e.left}<button class="b" onclick={() => s.stopRetrying()}>Stop reconnecting <kbd>Esc</kbd></button>
          {:else}<button class="b" onclick={() => app.close(s)}>Close tab <kbd>⌘W</kbd></button>{/if}
        </div>
      </div>
    {/if}
  </div>

  {#if s.above && !s.full}
    <div class="above"><div class="ui"><span>{s.cwd} · running {elapsed(s.now - s.since)}</span><span>Scrolled up · still printing</span></div><div>{s.above}</div></div>
  {/if}
  {#if s.selection.commands > 1}
    <div class="note float">
      <span>{plural(s.selection.lines, "line")} across {s.selection.commands} commands</span><span class="ui">⌘C copies them as shown, without Relay's captions</span>
      <button onclick={() => copyText(s.selected(true))}>Copy with $ prompts</button>
    </div>
  {:else if s.scrolledUp && s.fresh > 0 && !s.full}
    <button class="note float" onclick={() => s.follow()}><span>↓ {count(s.fresh)} new {s.fresh === 1 ? "line" : "lines"}</span><span class="ui">Jump to latest ⌘⇧↓</span></button>
  {/if}
</div>

<style>
  .plain { flex: none; padding: 4px 24px 8px 64px; display: flex; gap: 4px; }
  .plain b { font-weight: 400; color: var(--text); }
  .plain button { margin-left: auto; color: var(--text); }
  .float.panel { margin: 10px 0 0; max-width: 680px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
  .float.panel p { margin: 0; }
  label { display: flex; gap: 8px; align-items: center; }
  pre { margin: 0; max-height: 240px; overflow: auto; background: var(--bg); border-radius: 4px; padding: 8px 12px; font: 400 12px/18px var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
  .fail { color: var(--err); }
  .above { position: absolute; top: 0; left: 64px; right: 24px; background: var(--bg); padding: 4px 0 12px; z-index: 1; font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); }
  .above > div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .above .ui { font-family: var(--ui); font-weight: 400; display: flex; justify-content: space-between; margin-bottom: 4px; }
  .note { position: absolute; bottom: 24px; left: 50%; transform: translateX(-50%); display: flex; gap: 12px; align-items: center; color: var(--text); white-space: nowrap; z-index: 3; animation: none; }
  .note button { color: var(--text); margin-left: 8px; }
  @media (max-width: 760px) { .plain { padding-left: 40px; } .above { left: 40px; } }
</style>
