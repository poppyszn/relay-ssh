<script lang="ts">
  import { app, label } from "../app.svelte";
  import { elapsed, plural } from "../format";
  import { isLight, settings } from "../settings.svelte";
  import Dialog from "./Dialog.svelte";
  import Find from "./Find.svelte";
  import QuickOpen from "./QuickOpen.svelte";
  import SessionView from "./SessionView.svelte";
  import Shortcuts from "./Shortcuts.svelte";
  import Tabs from "./Tabs.svelte";

  $effect.pre(() => {
    document.documentElement.classList.toggle("light", isLight());
    document.documentElement.style.setProperty("--k", String(settings.scale));
  });
  function oncopycapture(e: ClipboardEvent) {
    if ((e.target as Element).closest?.("input")) return;
    const text = app.current?.selected();
    if (!text) return; // the live terminal answers for its own selection
    e.clipboardData!.setData("text/plain", text);
    e.preventDefault();
    e.stopPropagation();
  }
  app.open();
  void app.load();
</script>

<svelte:document {oncopycapture} />

<div class="window">
  <Tabs />
  <main>
    {#each app.tabs as session (session.id)}
      <SessionView {session} active={session.id === app.active} />
    {/each}
    {#if app.finding && app.current}<Find session={app.current} />{/if}
  </main>
</div>

{#if app.overlay === "open" || app.overlay === "palette"}
  {#key app.overlay}<QuickOpen palette={app.overlay === "palette"} />{/key}
{:else if app.overlay === "shortcuts"}
  <Shortcuts />
{/if}

{#if app.closing}
  {@const s = app.closing}
  <Dialog title={`Close the tab “${label(s, true).name}”?`} action="Close and stop" keys="⌘⌫" confirm={() => app.close(s, true)}>
    <p><code>{s.command}</code> is still running ({elapsed(s.now - s.since)}). Closing the tab stops it.</p>
  </Dialog>
{:else if app.quitting}
  <Dialog title="Quit Relay?" action="Quit and stop all" keys="⌘Q" confirm={() => app.quit(true)}>
    <p>
      {#if app.busy.length}{plural(app.busy.length, "tab is", "tabs are")} still running something. Quitting stops {app.busy.length === 1 ? "it" : "them"}{app.remote.length ? ` and closes ${plural(app.remote.length, "SSH session")}` : ""}.
      {:else}Quitting closes {plural(app.remote.length, "SSH session")}.{/if}
    </p>
    {#each app.busy as s (s.id)}
      <div class="busy"><span class="name">{label(s, true).name}</span><code>{s.command}</code><span class="ui">{elapsed(s.now - s.since)}</span></div>
    {/each}
  </Dialog>
{/if}

<style>
  .window { height: 100%; display: flex; flex-direction: column; }
  main { position: relative; flex: 1; min-height: 0; }
  .busy { display: flex; gap: 12px; color: var(--text); }
  .busy code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .busy .name { flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .busy .ui { margin-left: auto; white-space: nowrap; }
</style>
