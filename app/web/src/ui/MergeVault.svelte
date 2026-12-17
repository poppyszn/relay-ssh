<script lang="ts">
  // The fields that open a vault from a backup. Whoever shows them has the button.
  import { plural } from "../format";
  import { vault, words } from "../vault.svelte";
  let { done }: { done: (what: string) => void } = $props();
  let master = $state(""), mine = $state(""), problem = $state(""), busy = $state(false);
  void vault.load();

  export async function go() {
    if (busy || !master) { if (!master) problem = "Type the master password of the vault in the backup."; return; }
    busy = true; problem = "";
    try {
      const r = await vault.run<{ added: number; same: number }>("vault-merge", { master, mine });
      done((r.added ? `${plural(r.added, "entry", "entries")} added to your vault` : "Nothing new for your vault") + (r.same ? `, ${r.same} already there` : ""));
    } catch (e) { problem = words(e); }
    busy = false;
  }
</script>

<label class="field">Master password of the vault in the backup<input type="password" bind:value={master} autocomplete="off" oninput={() => (problem = "")} {@attach (i) => { setTimeout(() => i.focus()); }} /></label>
{#if !vault.state.unlocked}<label class="field">Your vault's master password, if it is another one<input type="password" bind:value={mine} autocomplete="off" oninput={() => (problem = "")} /></label>{/if}
{#if busy}<div class="ui">Opening…</div>{:else if problem}<p class="bad" role="alert">{problem}</p>{/if}
