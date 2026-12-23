<script lang="ts">
  import { app, label } from "../app.svelte";
  import { checks } from "../control";
  import { follow } from "../reid/menubar";
  import { elapsed, plural } from "../format";
  import { fontFamily, isLight, settings } from "../settings.svelte";
  import Backup from "./Backup.svelte";
  import MergeVault from "./MergeVault.svelte";
  import Schedule from "./Schedule.svelte";
  import Restore from "./Restore.svelte";
  import Dialog from "./Dialog.svelte";
  import Import from "./Import.svelte";
  import Sidebar from "./Sidebar.svelte";
  import Find from "./Find.svelte";
  import QuickOpen from "./QuickOpen.svelte";
  import SessionView from "./SessionView.svelte";
  import Shortcuts from "./Shortcuts.svelte";
  import Missions from "./Missions.svelte";
  import Notifications from "./Notifications.svelte";
  import { vault } from "../vault.svelte";
  import Settings from "./Settings.svelte";
  import Tabs from "./Tabs.svelte";
  import ReidBar from "../reid/ReidBar.svelte";

  $effect.pre(() => {
    document.documentElement.classList.toggle("light", isLight());
    document.documentElement.classList.toggle("contrast", settings.contrast);
    document.documentElement.classList.toggle("still", settings.motion === "reduced");
    document.documentElement.style.setProperty("--mono", fontFamily());
    document.documentElement.style.setProperty("--k", String(settings.scale));
  });
  function oncopycapture(e: ClipboardEvent) {
    if ((e.target as Element).closest?.("input, textarea, .side, .dialog")) return;
    const text = app.current?.selected();
    if (!text) return; // the live terminal answers for its own selection
    e.clipboardData!.setData("text/plain", text);
    e.preventDefault();
    e.stopPropagation();
  }
  if (checks) app.open(); else void app.back();
  void app.load();
  $effect(follow);
  $effect(() => { if (app.settled) app.write(app.layout); });
  void vault.load();
  app.tellGo();
  let reset = $state(""), merge: MergeVault | undefined = $state();
  $effect(() => { if (!vault.resetting) reset = ""; });
</script>

<svelte:document {oncopycapture} />

<div class="window">
  <Tabs />
  <div class="body">
  <main>
    {#each app.tabs as session (session.id)}
      <SessionView {session} active={session.id === app.active} />
    {/each}
    {#if app.finding && app.current}<Find session={app.current} />{/if}
  </main>
  {#if app.sidebar}<Sidebar />{/if}
  {#if app.settings}<Settings />{/if}
  </div>
  {#if settings.reid}<ReidBar />{/if}
  <Notifications />
</div>

{#if app.overlay === "open" || app.overlay === "palette"}
  {#key app.overlay}<QuickOpen palette={app.overlay === "palette"} />{/key}
{:else if app.overlay === "shortcuts"}
  <Shortcuts />
{:else if app.overlay === "missions"}
  <Missions />
{/if}

{#if app.deleting}
  {@const c = app.deleting}
  <Dialog title={`Delete ${c.name}?`} action="Delete" keys="⌘⌫" confirm={() => app.remove(c)}>
    <p>This removes the saved connection. Open tabs stay open, and no key or known host is touched.</p>
  </Dialog>
{:else if vault.deleting}
  {@const e = vault.deleting}
  <Dialog title={`Delete ${e.name}?`} action="Delete" keys="⌘⌫" confirm={() => app.removeEntry(e)}>
    <p>Relay won't offer it at prompts or pass it to commands again. The password itself still works wherever it is used.</p>
  </Dialog>
{:else if vault.resetting}
  <Dialog title="Reset the vault?" action="Reset vault" keys="⌘⌫" off={reset !== "reset vault"} confirm={() => { if (reset === "reset vault") void app.resetVault(reset); }}>
    <p>This deletes every entry on this Mac and the master password. It can't be undone. Saved connections and keys aren't touched.</p>
    <label class="ui">Type “reset vault” to confirm<input bind:value={reset} spellcheck="false" autocomplete="off" {@attach (i) => { setTimeout(() => i.focus()); }} /></label>
  </Dialog>
{:else if app.importing}
  <Import />
{:else if app.backing}
  <Backup />
{:else if app.restoring}
  <Restore start={app.restoring} />
{:else if app.merging}
  <Dialog title="Merge the vault from your backup" action="Merge vault entries" keys="↵" confirm={() => void merge?.go()} close="Later">
    {#snippet more()}<button class="b" onclick={async () => { await vault.run("vault-merge-drop").catch(() => {}); app.dismiss(); }}>Discard it</button>{/snippet}
    <div class="steps">
      <p>Its entries are added to your vault. Nothing in your vault changes. Discarding it leaves the backup file as it is.</p>
      <MergeVault bind:this={merge} done={(w) => { app.dismiss(); app.current?.say(w); }} />
    </div>
  </Dialog>
{:else if app.planning}
  <Schedule plan={app.planning} />
{:else if app.current?.pasted}
  {@const s = app.current}
  <Dialog title={`Paste ${plural(s.pasted.trimEnd().split(/\r\n|\r|\n/).length, "line")}?`} action="Paste" keys="⌘↵" confirm={() => s.paste()}>
    <p>What is running here may act on each line as soon as it arrives.</p>
    <pre class="what">{s.pasted}</pre>
  </Dialog>
{:else if app.checking}
  {@const c = app.checking}
  <Dialog title="Run this restored command?" action="Run" keys="⌘↵" confirm={() => app.trust(c)}>
    {#snippet more()}<button class="b" onclick={() => { app.dismiss(); app.edit(c); }}>Edit first</button>{/snippet}
    <p>{c.name} came from the backup {c.restored} and hasn't been run since. Check the command before Relay runs it.</p>
    <pre class="what">{c.command}</pre>
  </Dialog>
{/if}
{#if app.closing}
  {@const s = app.closing}
  <Dialog title={`Close the tab “${label(s, true).name}”?`} action="Close and stop" keys="⌘⌫" confirm={() => app.close(s, true)}>
    <p><code>{s.command}</code> is still running ({elapsed(s.now - s.since)}). Closing the tab stops it.</p>
  </Dialog>
{:else if app.quitting}
  <Dialog title="Quit Relay?" action="Quit and stop all" keys="⌘Q" confirm={() => app.quit(true)}>
    {#snippet more()}{#if app.canStay}<button class="b" onclick={() => app.stay()}>Quit and keep running</button>{/if}{/snippet}
    <p>
      {#if app.busy.length}{plural(app.busy.length, "tab is", "tabs are")} still running something. Quitting stops {app.busy.length === 1 ? "it" : "them"}{app.remote.length ? ` and closes ${plural(app.remote.length, "SSH session")}` : ""}.
      {:else}Quitting closes {plural(app.remote.length, "SSH session")}.{/if}
      {#if app.canStay}Relay can also leave {app.busy.length + app.remote.length === 1 ? "it" : "them"} running, and show {app.busy.length + app.remote.length === 1 ? "it" : "them"} again when you open it.{/if}
    </p>
    {#each app.busy as s (s.id)}
      <div class="busy"><span class="name">{label(s, true).name}</span><code>{s.command}</code><span class="ui">{elapsed(s.now - s.since)}</span></div>
    {/each}
  </Dialog>
{/if}

<style>
  .window { height: 100%; display: flex; flex-direction: column; }
  .body { position: relative; overflow: clip; /* a field that slides in must not scroll the window to itself */ flex: 1; min-height: 0; display: flex; }
  main { position: relative; flex: 1; min-width: 0; }
  label { display: flex; flex-direction: column; gap: 4px; }
  label input { all: unset; background: var(--bg); border-radius: 4px; padding: 6px 10px; font: 400 13px/20px var(--mono); color: var(--text); user-select: text; -webkit-user-select: text; }
  label input:focus { outline: 1px solid var(--accent); }
  .what { margin: 0; background: var(--bg); border-radius: 4px; padding: 8px 12px; font: 400 13px/20px var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 40vh; overflow-y: auto; }
  .busy { display: flex; gap: 12px; color: var(--text); }
  .busy code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .busy .name { flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .busy .ui { margin-left: auto; white-space: nowrap; }
</style>
