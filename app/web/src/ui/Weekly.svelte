<script lang="ts">
  import { app } from "../app.svelte";
  import { ask } from "../control";
  import { save, settings } from "../settings.svelte";
  import { words } from "../vault.svelte";
  import Dialog from "./Dialog.svelte";
  let pass = $state(""), again = $state(""), problem = $state(""), busy = $state(false);
  async function go() {
    if (busy) return;
    if ([...pass].length < 12) { problem = "A backup passphrase needs at least 12 characters."; return; }
    if (pass !== again) { problem = "The two passphrases don't match."; return; }
    busy = true; problem = "";
    try { await ask("weekly-on", { passphrase: pass }); settings.lastBackup = Date.now(); save(); app.dismiss(); } catch (e) { problem = words(e); }
    busy = false;
  }
</script>

<Dialog title="Back up every week" action={busy ? "Making the first one…" : "Turn on"} keys="⌘↵" off={busy} confirm={go}>
  <div class="steps">
    <p>Relay makes the first backup now and then one a week while it is open, with your connections, managed keys and vault. It never deletes old ones.</p>
    <label class="field">Backup passphrase<input type="password" bind:value={pass} autocomplete="off" oninput={() => (problem = "")} {@attach (i) => { setTimeout(() => i.focus()); }} /></label>
    <label class="field">Confirm passphrase<input type="password" bind:value={again} autocomplete="off" oninput={() => (problem = "")} /></label>
    <p>The passphrase isn't kept on this Mac. You need it to restore, and Relay can't recover it.</p>
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  </div>
</Dialog>
