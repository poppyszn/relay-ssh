<script lang="ts">
  import { app } from "../app.svelte";
  import { ask } from "../control";
  import { plural } from "../format";
  import Dialog from "./Dialog.svelte";

  interface Host { name: string; host: string; user: string; port: number; jump: string; saved: boolean }
  let found: { hosts: Host[]; skipped: { name: string; why: string }[] } | undefined = $state(), problem = $state(""), off: Record<string, boolean> = $state({});
  const hosts = $derived(found?.hosts.filter((h) => !h.saved) ?? []);
  const take = $derived(hosts.filter((h) => !off[h.name]));
  void ask<NonNullable<typeof found>>("import-list").then((f) => { found = f; }, (e) => { problem = e.message; });

  async function go() {
    if (!take.length) return;
    try {
      const n = await ask<number>("import", take.map((h) => h.name));
      await app.load();
      app.dismiss();
      app.sidebar = true;
      app.current?.say(`${plural(n, "connection")} imported`);
    } catch (e) { problem = (e as Error).message; }
  }
</script>

<Dialog title="Import from ~/.ssh/config" action={take.length ? `Import ${plural(take.length, "host")}` : "Import"} off={!take.length} keys="⌘↵" wide confirm={go}>
  <p class="ui">Relay reads the file and changes nothing in it. Keys stay where they are.</p>
  <div class="scroll">
    {#if problem}<p class="bad">{problem}</p>
    {:else if found && !hosts.length}<p>{found.hosts.length ? "Every host in it is already saved." : "There is no host in it to import."}</p>{/if}
    <div class="grid">
      {#each hosts as h (h.name)}
        <label><input type="checkbox" checked={!off[h.name]} onchange={(e) => (off[h.name] = !e.currentTarget.checked)} />
          <span><b>{h.name}</b><code>{h.user}@{h.host}{h.port === 22 ? "" : ` · port ${h.port}`}{h.jump ? ` · via ${h.jump}` : ""}</code></span></label>
      {/each}
    </div>
    {#if found && (found.skipped.length || found.hosts.length > hosts.length)}
      <div class="ui head">Skipped</div>
      {#each found.hosts.filter((h) => h.saved) as h (h.name)}<div class="skip"><code>{h.name}</code><span class="ui">Already saved</span></div>{/each}
      {#each found.skipped as s}<div class="skip"><code>{s.name}</code><span class="ui">{s.why}</span></div>{/each}
    {/if}
  </div>
</Dialog>

<style>
  .scroll { max-height: min(440px, 60vh); overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 20px; }
  label { display: flex; gap: 10px; min-width: 0; } label input { margin-top: 3px; }
  label span { display: flex; flex-direction: column; min-width: 0; }
  b { font-weight: 500; color: var(--text); }
  code { color: var(--sec); overflow-wrap: anywhere; }
  .head { margin-top: 8px; }
  .skip { display: flex; flex-direction: column; } .skip code { color: var(--text); }
  .bad { color: var(--err); }
</style>
