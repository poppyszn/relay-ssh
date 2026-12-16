<script lang="ts">
  // How to let regular aws use keys that are kept in aws-vault. Shown only when aws-vault is installed and the
  // profile doesn't say where its keys are. Relay never writes the user's aws config, so the line is copied.
  import { onMount } from "svelte";
  import { app } from "../app.svelte";
  import { vaultLine, type AwsProfile } from "../connections";
  import { ask, copyText } from "../control";
  let { profile, open = false }: { profile: string; open?: boolean } = $props();

  let profiles: AwsProfile[] = $state([]), installed = $state(false), copied = $state(false), still = $state(false);
  // svelte-ignore state_referenced_locally
  let shown = $state(open);
  const p = $derived(installed ? profiles.find((x) => x.name === (profile.trim() || "default") && x.keyless) : undefined);
  const line = $derived(p ? vaultLine(p) : "");
  const read = async () => { profiles = (await ask<{ profiles: AwsProfile[] }>("choices")).profiles; };
  onMount(() => { void read(); void app.checkTools(["aws-vault"]).then(() => { installed = !app.missing.includes("aws-vault"); }); });
  $effect(() => { profile; still = copied = false; });
</script>

{#if p}
  <div class="guide">
    {#if !shown}
      <p>Are this profile's keys in aws-vault? <button type="button" onclick={() => (shown = true)}>Set it up</button></p>
    {:else}
      <p><b>Use your aws-vault keys</b></p>
      <p>You have aws-vault, and the profile <code>{p.keyless}</code> doesn't say where its keys are. One line lets <code>aws</code> ask aws-vault for them. They stay there, and Relay never sees them.</p>
      <p>1. Add this to <code>~/.aws/config</code>, under <code>{p.keyless === "default" ? "[default]" : `[profile ${p.keyless}]`}</code>:</p>
      <div class="line"><code>{line}</code><button type="button" onclick={() => { void copyText(line); copied = true; }}>{copied ? "Copied" : "Copy"}</button></div>
      <p>2. Save the file, then <button type="button" onclick={async () => { still = false; await read(); still = !!p; }}>check again</button></p>
      {#if still}<p role="status">The line isn't under that profile yet.</p>{/if}
      <p class="ui">macOS may ask whether aws-vault can use its keychain{p.mfa ? ", and a window asks for your one-time code" : ""}.</p>
    {/if}
  </div>
{:else if shown && still === false && profiles.some((x) => x.name === (profile.trim() || "default") && !x.keyless) && copied}
  <div class="guide"><p role="status">✓ Set up. This profile now gets its keys by itself.</p></div>
{/if}

<style>
  .guide { display: flex; flex-direction: column; gap: 8px; font: 400 calc(12px * var(--k)) / calc(18px * var(--k)) var(--ui); letter-spacing: 0; color: var(--body); background: var(--l2); border-radius: 4px; padding: 10px 12px; max-width: 680px; }
  p { margin: 0 !important; overflow-wrap: anywhere; }
  b { font-weight: 500; color: var(--text); }
  button { color: var(--text); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--outline); }
  .line { display: flex; gap: 12px; align-items: baseline; background: var(--bg); border-radius: 4px; padding: 8px 10px; }
  .line code { flex: 1; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
</style>
