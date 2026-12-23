<script lang="ts">
  import { app } from "../app.svelte";
  import { day, howMany, outcome, size, vaultName, type Choice, type Chosen, type Inside, type Restored, partNames } from "../backup";
  import { ask } from "../control";
  import { plural } from "../format";
  import { vault, words } from "../vault.svelte";
  import { take } from "../portable";
  import Dialog from "./Dialog.svelte";
  import MergeVault from "./MergeVault.svelte";
  let { start }: { start: Chosen } = $props();

  // svelte-ignore state_referenced_locally
  let file = $state(start), inside: Inside | undefined = $state(), result: Restored | undefined = $state();
  let pass = $state(""), wrong = $state(false), problem = $state(""), busy = $state(false), withVault = $state(true), withSettings = $state(true);
  let choices: Record<string, Choice> = $state({}), merged = $state(""), later = $state(false), merge: MergeVault | undefined = $state();
  const step = $derived(result ? 4 : inside ? 3 : file.damaged ? 1 : 2);
  const restored = $derived(result ? result.added.length + result.kept.length + result.replaced.length : 0);
  const merging = $derived(result?.vault === "waiting" && !merged && !later);

  async function open(passphrase = "") {
    if (busy) return;
    busy = true; problem = ""; wrong = false;
    try {
      const got = await ask<Inside>("restore-open", { passphrase });
      if (got.damaged) file = { ...file, damaged: true };
      else if (got.wrong) wrong = true;
      else { inside = got; choices = Object.fromEntries(got.clashes.map((c) => [c.id, "both"])); pass = ""; }
    } catch (e) { problem = words(e); }
    busy = false;
  }
  async function another() {
    try {
      const next = await ask<Chosen | null>("restore-choose", {});
      if (!next) return;
      file = next; inside = undefined; pass = problem = ""; wrong = false;
      if (!next.encrypted && !next.damaged) void open();
    } catch (e) { problem = words(e); }
  }
  async function go() {
    if (busy) return;
    busy = true; problem = "";
    try { result = await ask<Restored>("restore-do", { choices, vault: !!inside?.vault && withVault, settings: !!inside?.settings && withSettings }); if (result.settings) take(result.settings); await app.load(); await vault.load(); }
    catch (e) { problem = `Nothing was restored. ${words(e)}`; }
    busy = false;
  }
  // An old backup without a passphrase opens by itself.
  // svelte-ignore state_referenced_locally
  if (!file.encrypted && !file.damaged) void open();

  const act = $derived(
    step === 1 ? { name: "Choose another file", keys: "↵", run: another }
    : step === 2 ? { name: busy ? "Opening…" : "Continue", keys: "↵", run: () => void (file.encrypted && pass && open(pass)) }
    : step === 3 ? { name: busy ? "Restoring…" : "Restore", keys: "⌘⇧↵", run: go }
    : merging ? { name: "Merge vault entries", keys: "↵", run: () => void merge?.go() } : { name: "", keys: "", run: () => {} });
</script>

<Dialog title={result ? "Restore complete" : "Restore from backup"} note={result ? file.name : step === 3 ? "Nothing changes until you press Restore" : "Nothing changes until the last step"}
  action={act.name} keys={act.keys} confirm={act.run} off={busy || (step === 2 && !pass)} close={result ? "Done" : "Cancel"} back={step === 3 && file.encrypted ? () => (inside = undefined) : undefined} wide>
  {#snippet more()}
    {#if step === 2}<button class="b" onclick={another}>Choose another file</button>{/if}
    {#if merging}<button class="b" onclick={() => (later = true)}>Do this later</button>{/if}
  {/snippet}
  <div class="ui path-of" aria-label={`Step ${step} of 4`}>{#each ["File", "Passphrase", "Contents", "Result"] as s, i (s)}<span class:on={i + 1 === step}>{i + 1} {s}</span>{/each}</div>
  <div class="steps">
    {#if result}
      <div class="ui">Restored</div>
      <div class="it"><span>{restored ? "✓" : "–"}</span><div><b>{plural(restored, "connection")}</b>{#if outcome(result)}<small>{outcome(result)}</small>{/if}</div></div>
      {#if result.keys.length}<div class="it"><span>✓</span><div><b>{plural(result.keys.length, "SSH key")}</b><small>{result.keys.join(", ")}</small></div></div>{/if}
      {#if result.vault === "placed"}<div class="it"><span>✓</span><div><b>{vaultName(result.entries)}</b><small>Unlock it with the master password it had when backed up.</small></div></div>{/if}
      {#if merged}<div class="it"><span>✓</span><div><b>Vault</b><small>{merged}</small></div></div>{/if}
      {#if result.runbooks}<div class="it"><span>✓</span><div><b>{plural(result.runbooks, "runbook")}</b></div></div>{/if}
      {#if result.settings}<div class="it"><span>✓</span><div><b>Settings and shortcuts</b></div></div>{/if}
      {#if result.commands}<div class="it"><span class="warn">!</span><div><b>Saved commands need a check</b><small>{result.commands === 1 ? "1 restored connection runs a command" : `${result.commands} restored connections run commands`}. Relay shows you the exact command and asks before it runs the first time.</small></div></div>{/if}
      {#if result.trouble || result.skipped.length || result.vault === "skipped" || result.vault === "failed" || (result.vault === "waiting" && !merged)}
        <div class="ui">Not restored</div>
        {#if result.trouble}<div class="it"><span>–</span><div><b>Runbooks</b><small>{result.trouble}</small></div></div>{/if}
        {#each result.skipped as s (s)}<div class="it"><span>–</span><div><b>{s}</b><small>You chose Skip</small></div></div>{/each}
        {#if result.vault && result.vault !== "placed" && !merged}<div class="it"><span>–</span><div><b>{vaultName(result.entries)}</b><small>{result.vault === "skipped" ? "You left it out" : result.vault === "failed" ? result.problem : later ? "It waits in the Vault tab until you merge it" : "Waiting for the master password it had when backed up"}</small></div></div>{/if}
      {/if}
      {#if merging}<MergeVault bind:this={merge} done={(w) => (merged = w)} />{/if}
    {:else}
      <div class="of"><span class="ui">File</span><code>{file.name} · {size(file.size)}{inside ? ` · created ${day(inside.created)}` : ""}</code></div>
      {#if step === 1}
        <p class="bad" role="alert">This file can't be read.</p>
        <p>It may be incomplete, or it was changed after the backup was made. Nothing has been restored.</p>
        <p class="ui">If you copied it from another Mac, copy it again and check its size matches.</p>
      {:else if step === 2}
        {#if file.encrypted}
          <label class="field">Backup passphrase<input type="password" bind:value={pass} autocomplete="off" oninput={() => (wrong = false)} {@attach (i) => { setTimeout(() => i.focus()); }} /></label>
          {#if wrong}<p class="bad" role="alert">That passphrase doesn't open this backup.</p><p>Check for typing mistakes. Relay can't recover a lost passphrase.</p>{/if}
          <p class="ui">This is the passphrase chosen when the backup was made, not your master password.</p>
        {/if}
      {:else if inside}
        {#if !file.encrypted}<p class="warn">This old backup isn't encrypted: anyone with the file can read the keys in it. Delete it once you have made a new one.</p>{/if}
        <div class="ui">Contents</div>
        {#if inside.without.length}<p class="ui">Left out when it was made: {inside.without.map((p) => partNames[p] ?? p).join(" and ")}.</p>{/if}
        {#if !inside.without.includes("connections")}<div class="it"><span>✓</span><div><b>{howMany(inside)}</b>{#if inside.same}<small>{inside.same === inside.connections ? "All of them are" : `${inside.same} ${inside.same === 1 ? "is" : "are"}`} already here, exactly the same.</small>{/if}</div></div>{/if}
        {#if inside.keys.length}<div class="it"><span>✓</span><div><b>{plural(inside.keys.length, "SSH key")} Relay manages</b><small>{inside.keys.join(", ")}</small></div></div>{/if}
        {#if inside.vault}<label class="it"><input type="checkbox" bind:checked={withVault} /><div><b>{vaultName(inside.entries)}</b><small>{vault.state.exists ? "Locked with the master password it had when backed up. You enter it after restoring to merge the entries." : "Becomes the vault on this Mac, with the master password it had when backed up."}</small></div></label>{/if}
        {#if inside.runbooks}<div class="it"><span>✓</span><div><b>{plural(inside.runbooks, "runbook")}</b><small>They come in beside yours.</small></div></div>{/if}
        {#if inside.settings}<label class="it"><input type="checkbox" bind:checked={withSettings} /><div><b>Settings and shortcuts</b><small>They take the place of the ones here. What protects this Mac stays as it is.</small></div></label>{/if}
        {#if inside.clashes.length}
          <div class="ui">{inside.clashes.length === 1 ? "1 connection is" : `${inside.clashes.length} connections are`} here already, but not the same</div>
          {#each inside.clashes as c (c.id)}
            <label class="pick"><span><b>{c.name}</b>{#if c.mine !== c.name}<small>Yours is called {c.mine}</small>{/if}</span>
              <select bind:value={choices[c.id]}><option value="both">Keep both</option><option value="replace">Replace mine</option><option value="skip">Skip</option></select></label>
          {/each}
          <p class="ui">Keep both adds “-restored” to the name of the restored copy if yours has the same.</p>
          {#if inside.clashes.length > 1}<div class="all">{#each [["both", "Keep both"], ["replace", "Replace mine"], ["skip", "Skip"]] as [v, name] (v)}<button onclick={() => { for (const c of inside!.clashes) choices[c.id] = v as Choice; }}>Set all to {name}</button>{/each}</div>{/if}
        {/if}
      {/if}
    {/if}
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
  </div>
</Dialog>

<style>
  .path-of { display: flex; gap: 16px; margin: 4px 0; } .path-of .on { color: var(--text); font-weight: 500; }
  .of { display: flex; gap: 24px; align-items: baseline; } .of code { overflow-wrap: anywhere; }
  .pick { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
  .pick > span { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
  select { all: unset; box-sizing: border-box; width: 180px; flex: none; background: var(--bg); border-radius: 4px; padding: 6px 10px; color: var(--text);
    background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(-45deg, transparent 50%, var(--muted) 50%); background-size: 4px 4px; background-position: right 14px center, right 10px center; background-repeat: no-repeat; }
  select:focus { outline: 1px solid var(--accent); }
  .all { display: flex; gap: 16px; color: var(--text); } .all button:hover { text-decoration: underline; text-underline-offset: 3px; }
</style>
