<script lang="ts">
  import { app } from "../app.svelte";
  import { leftIn, when, type Plan } from "../backup";
  import { ask } from "../control";
  import { save, settings } from "../settings.svelte";
  import { words } from "../vault.svelte";
  import Dialog from "./Dialog.svelte";
  let { plan }: { plan: Plan } = $props();
  let pass = $state(""), again = $state(""), problem = $state(""), busy = $state(false);
  async function go() {
    if (busy) return;
    if ([...pass].length < 12) { problem = "A backup passphrase needs at least 12 characters."; return; }
    if (pass !== again) { problem = "The two passphrases don't match."; return; }
    busy = true; problem = "";
    try { await ask("schedule-on", { passphrase: pass }); settings.lastBackup = Date.now(); save(); app.dismiss(); } catch (e) { problem = words(e); }
    busy = false;
  }
</script>

<Dialog title={plan.on ? "Change the backup passphrase" : "Back up automatically"} action={busy ? "Making a backup…" : plan.on ? "Change" : "Turn on"} keys="⌘↵" off={busy} confirm={go}>
  <div class="steps">
    {#if plan.on}<p>It counts from the backup Relay makes now. The ones you already have still open with the old passphrase.</p>
    {:else}<p>Relay makes the first backup now and then one {when(plan)}, with {leftIn(plan.skip)}.</p>{/if}
    <label class="field">Backup passphrase<input type="password" bind:value={pass} autocomplete="off" oninput={() => (problem = "")} {@attach (i) => { setTimeout(() => i.focus()); }} /></label>
    <label class="field">Confirm passphrase<input type="password" bind:value={again} autocomplete="off" oninput={() => (problem = "")} /></label>
    <p>The passphrase isn't kept on this Mac. You need it to restore, and Relay can't recover it.</p>
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  </div>
</Dialog>
