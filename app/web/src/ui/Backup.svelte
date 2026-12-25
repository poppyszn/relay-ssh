<script lang="ts">
  import { app } from "../app.svelte";
  import { day, howMany, vaultName, type Contents } from "../backup";
  import type { KeptKey } from "../connections";
  import { ask } from "../control";
  import { plural } from "../format";
  import { save, settings } from "../settings.svelte";
  import { words } from "../vault.svelte";
  import Dialog from "./Dialog.svelte";

  let has: Contents | undefined = $state(), path = $state(""), skip: string[] = $state([]), pass = $state(""), again = $state(""), problem = $state(""), busy = $state(false);
  void ask<Contents>("backup", {}).then((c) => { has = c; path = c.path; }, (e) => { problem = words(e); });
  const long = $derived([...pass].length >= 12);

  const any = $derived(!!has && Object.entries({ connections: true, keys: has.keys.length, vault: has.vault, settings: has.settings }).some(([p, there]) => there && !skip.includes(p)));

  async function choose() {
    try { path = await ask<string>("backup-choose", {}); problem = ""; } catch (e) { problem = words(e); }
  }
  async function keep(key: string) {
    try {
      const k = await ask<KeptKey>("keep-key", { key });
      if (has) has = { ...has, keys: [...new Set([...has.keys, k.key])].sort(), linked: has.linked.filter((l) => l.key !== key) };
      problem = ""; void app.load();
    } catch (e) { problem = words(e); }
  }
  async function go() {
    if (busy || !has) return;
    if (!long) { problem = "A backup passphrase needs at least 12 characters."; return; }
    if (pass !== again) { problem = "The two passphrases don't match."; return; }
    busy = true; problem = "";
    try {
      const made = await ask<{ path: string }>("backup-make", { passphrase: pass, skip });
      settings.lastBackup = Date.now(); save();
      app.dismiss();
      app.current?.say(`Backup saved to ${made.path}`);
    } catch (e) { problem = words(e); }
    busy = false;
  }
</script>

{#snippet tick(part: string)}<input type="checkbox" checked={!skip.includes(part)} onchange={(e) => { skip = e.currentTarget.checked ? skip.filter((p) => p !== part) : [...skip, part]; }} />{/snippet}

<Dialog title="Back up" note={settings.lastBackup ? `Last backup ${day(settings.lastBackup)}` : "No backup made here yet"} action={busy ? "Creating…" : "Create backup"} keys="⌘↵" wide off={busy || !has || !any} confirm={go}>
  <div class="steps">
    {#if has}
      <div class="ui">What to back up</div>
      <label class="it">{@render tick("connections")}<div><b>{howMany(has)}</b><small>With their settings and port forwards.</small></div></label>
      {#if has.keys.length}<label class="it">{@render tick("keys")}<div><b>{plural(has.keys.length, "SSH key")} Relay manages</b><small>{skip.includes("keys") ? "Left out: connections that use them won't sign in until you copy the keys yourself." : has.keys.join(", ")}</small></div></label>{/if}
      {#if has.vault}
        <label class="it">{@render tick("vault")}<div><b>{vaultName(has.entries)}</b><small>Stays locked with its master password. The backup passphrase alone does not open it.</small></div></label>
      {/if}
      {#if has.settings}<label class="it">{@render tick("settings")}<div><b>Settings and shortcuts</b><small>What protects this Mac, such as when the vault locks, is chosen again on another one.</small></div></label>{/if}
      {#if has.linked.length}
        <div class="ui">Not included: linked SSH keys</div>
        <p>These keys stay in their own files. Have Relay keep a copy to include one.</p>
        {#each has.linked as l (l.key)}<div class="it"><span>–</span><div><code>{l.key}</code><small>Used by {l.used.join(", ")}{l.missing ? ". This key file is missing" : ""}</small></div>{#if !l.missing}<button class="b keep" onclick={() => keep(l.key)} aria-label={`Keep a copy of ${l.key}`}>Keep a copy</button>{/if}</div>{/each}
      {/if}
      <div class="two">
        <label class="field">Backup passphrase<input type="password" bind:value={pass} autocomplete="off" {@attach (i) => { setTimeout(() => i.focus()); }} oninput={() => (problem = "")} /></label>
        <label class="field">Confirm passphrase<input type="password" bind:value={again} autocomplete="off" oninput={() => (problem = "")} /></label>
      </div>
      <div class="ui">{!pass ? "At least 12 characters." : !long ? `${12 - [...pass].length} more to go.` : !again ? "Long enough." : pass === again ? "✓ Passphrases match" : "Not the same yet."}</div>
      <p>Relay can't recover this passphrase. Without it, this backup can't be opened.</p>
      <div class="field">Save to<div class="line"><code class="path">{path}</code><button class="b" onclick={choose}>Choose…</button></div></div>
    {/if}
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  </div>
</Dialog>

<style>
  .keep { margin-left: auto; align-self: flex-start; flex: none; }
</style>
