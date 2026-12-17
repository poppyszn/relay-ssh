<script lang="ts">
  import { untrack } from "svelte";
  import { keysOf } from "../shortcuts.svelte";
  import { app } from "../app.svelte";
  import { plural } from "../format";
  import { found, isEnv, lastUsed, uses, type Entry } from "../vault";
  import { vault, words } from "../vault.svelte";
  import VaultEntry from "./VaultEntry.svelte";

  let master = $state(""), again = $state(""), old = $state(""), problem = $state(""), busy = $state(false);
  let text = $state(""), picked = $state(""), list: HTMLElement | undefined = $state(), search: HTMLInputElement | undefined = $state();
  const v = $derived(vault.state);
  const view = $derived(!vault.known ? "" : !v.exists ? "create" : !v.unlocked ? "locked" : vault.changing ? "change" : vault.editing ? "entry" : "list");
  const rows = $derived(found(v.entries, text)), now = $derived(rows.find((e) => e.id === picked) ?? (text.trim() ? rows[0] : undefined));
  const length = $derived([...master].length), matches = $derived(master === again), ready = $derived(length >= 12 && matches);

  // The vault changes by itself too, by locking for example. Then the keyboard stays where it is.
  const free = () => !document.activeElement?.closest(".session");
  $effect(() => { view; master = again = old = problem = ""; });
  $effect(() => { if (view === "list" && !vault.deleting && free()) untrack(() => (v.entries.length ? search : list)?.focus()); });
  $effect(() => { if (!v.wait) return; const t = setInterval(() => void vault.load(), 1000); return () => clearInterval(t); });
  $effect(() => { if (now) list?.querySelector(`[data-id="${now.id}"]`)?.scrollIntoView({ block: "nearest" }); });

  async function run(kind: string, body: object) {
    if (busy) return;
    busy = true; problem = "";
    try { await vault.run(kind, body); master = again = old = ""; vault.changing = false; }
    catch (e) { problem = words(e); }
    busy = false;
  }
  const go = () => {
    if (view === "locked") { if (master && !v.wait) void run("vault-unlock", { master }); }
    else if (!ready) problem = length < 12 ? "A master password needs at least 12 characters." : "The two passwords don't match.";
    else if (view === "create") void run("vault-create", { master });
    else void run("vault-change", { old, master });
  };
  const leave = () => { if (view === "change") vault.changing = false; else app.do("sidebar"); };
  function form(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.metaKey || view === "locked")) { e.preventDefault(); go(); }
    else if (e.key === "Escape") { e.preventDefault(); leave(); }
  }
  function keys(e: KeyboardEvent) {
    const typing = e.target === search, step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && !e.metaKey) { const i = now ? rows.indexOf(now) : step > 0 ? -1 : rows.length; if (rows.length) picked = rows[(i + step + rows.length) % rows.length].id; if (!typing || !text) list?.focus(); }
    else if (e.key === "Escape") { if (text) text = ""; else app.current?.focus(); }
    else if (e.key === "Enter" && now && (typing || e.target === list)) act(now);
    else if (e.metaKey && e.key === "Backspace" && now && !typing) vault.deleting = now;
    else if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    else if (e.key === "/") search?.focus();
    else if (e.key.toLowerCase() === "e" && now) vault.editing = now;
    else return;
    e.preventDefault();
  }
  const act = (e: Entry) => { if (isEnv(e)) void app.give(e); else vault.editing = e; };
</script>

{#snippet secret(label: string, value: string, set: (v: string) => void, first = false)}
  <label>{label}<input type="password" {value} oninput={(e) => { set(e.currentTarget.value); problem = ""; }} autocomplete="off" {@attach (i) => { if (first && free()) i.focus(); }} /></label>
{/snippet}

{#if view === "entry" && vault.editing}
  {#key vault.editing}<VaultEntry start={vault.editing} />{/key}
{:else if view === "list"}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="pane" role="group" aria-label="Vault" onkeydown={keys}>
    {#if v.entries.length}<label class="search"><input bind:this={search} bind:value={text} aria-label="Search entries" placeholder={`Search ${plural(v.entries.length, "entry", "entries")}`} spellcheck="false" autocomplete="off" /><span class="ui">/</span></label>{/if}
    {#if v.waiting}<p class="waits">A vault from your backup waits to be merged. <button onclick={() => (app.merging = true)}>Merge…</button></p>{/if}
    <div class="list" role="listbox" tabindex="0" aria-label="Vault entries" bind:this={list}>
      {#if !v.entries.length}
        <div class="none">
          <h2>No entries yet</h2>
          <p>Add a password to have Relay offer it at a matching prompt, or a secret to pass to a command as an environment variable.</p>
          <p>When you type a password at a prompt Relay can check, it also offers to save it.</p>
          <button class="b primary" onclick={() => app.do("new-entry")}>Add entry <kbd>{keysOf("new-connection")}</kbd></button>
        </div>
      {:else if !rows.length}<p>Nothing matches “{text.trim()}”</p>{/if}
      {#each rows as e (e.id)}
        {@const on = now?.id === e.id}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class="item" class:on role="option" tabindex="-1" aria-selected={on} data-id={e.id} onclick={() => (picked = e.id)} ondblclick={() => act(e)}>
          <div class="line"><span class="name">{e.name}</span><span class="ui">{lastUsed(e)}</span></div>
          <div class="ui">{uses(e)}</div>
          {#if on}
            {#if e.purpose}<div class="ui">{e.purpose}</div>{/if}
            <div class="ui does">
              {#if isEnv(e)}<button onclick={() => act(e)}>↵ Use for the next command</button>{/if}
              <button onclick={() => (vault.editing = e)}>{isEnv(e) ? "E" : "↵"} Edit</button><button onclick={() => (vault.deleting = e)}>⌘⌫ Delete</button>
            </div>
          {/if}
        </div>
      {/each}
    </div>
    <div class="row foot">
      {#if v.entries.length}<button class="b" onclick={() => app.do("new-entry")}>Add entry <kbd>{keysOf("new-connection")}</kbd></button>{/if}
      <button class="b" onclick={() => app.do("vault-lock")}>Lock now <kbd>{keysOf("vault-lock")}</kbd></button>
      <button class="b" onclick={() => (vault.changing = true)}>Change master…</button>
    </div>
  </div>
{:else if view}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <form class="pane say" onkeydown={form} onsubmit={(e) => e.preventDefault()} autocomplete="off">
    {#if view === "create"}
      <h2>Create your vault</h2>
      <p>The vault keeps passwords and secrets encrypted on this Mac. Relay offers them at password prompts and to commands you choose.</p>
      {#if v.old}
        <p>The Relay you have installed already has a vault. You can start with a copy of it, under the same master password.</p>
        <div class="row"><button type="button" class="b" onclick={() => run("vault-adopt", {})}>Use a copy of it</button></div>
      {/if}
      {@render secret("Master password", master, (x) => (master = x), true)}
      {@render secret("Confirm master password", again, (x) => (again = x))}
    {:else if view === "change"}
      <h2>Change master password</h2>
      {@render secret("Current master password", old, (x) => (old = x), true)}
      {@render secret("New master password", master, (x) => (master = x))}
      {@render secret("Confirm new master password", again, (x) => (again = x))}
    {:else}
      <h2>The vault is locked</h2>
      <p>Entries are encrypted on this Mac with your master password.</p>
      {@render secret("Master password", master, (x) => (master = x), true)}
    {/if}
    {#if problem && !v.wait}
      <p role="alert"><span class="bad">{problem}</span>{#if problem.startsWith("That isn't")}{" "}Check Caps Lock and your keyboard layout.{/if}</p>
      {#if view === "locked"}<p class="ui">After 5 wrong tries Relay waits 30 seconds before the next one.</p>{/if}
    {:else if v.wait}<p class="bad" role="alert">That was 5 wrong tries. You can try again in {v.wait} s.</p>
    {:else if view !== "locked" && master}
      <p class="ui" role="status">{length < 12 ? `${12 - length} more characters needed` : again && !matches ? "The two don't match yet" : matches ? `✓ Passwords match · ${length} characters` : "Type it once more below"}</p>
    {/if}
    {#if view !== "locked"}
      <p>Relay can't recover a lost master password. If you forget it, the only way back is to reset the vault and lose its entries.{#if view === "change"} Vaults inside older backups still open with the old one.{/if}</p>
    {/if}
    <div class="row">
      {#if view === "locked"}<button type="button" class="b primary" disabled={busy || !!v.wait} onclick={go}>{busy ? "Opening…" : "Unlock"} <kbd>↵</kbd></button>
      {:else}
        <button type="button" class="b primary" disabled={busy} onclick={go}>{view === "create" ? "Create vault" : "Change password"} <kbd>⌘↵</kbd></button>
        <button type="button" class="b" onclick={leave}>{view === "create" ? "Not now" : "Cancel"} <kbd>Esc</kbd></button>
      {/if}
    </div>
    {#if view === "locked"}<p class="ui">Forgot it? <button type="button" class="link" onclick={() => (vault.resetting = true)}>Reset the vault</button></p>{/if}
  </form>
{/if}

<style>
  .waits { margin: 12px 16px 0; color: var(--text); } .waits button { text-decoration: underline; text-underline-offset: 3px; }
  .pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .say { gap: 14px; padding: 8px 16px 16px; overflow-y: auto; }
  h2 { margin: 4px 0 0; font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); color: var(--text); }
  p { margin: 0; color: var(--text); overflow-wrap: anywhere; } p.ui { color: var(--muted); }
  .say label { display: flex; flex-direction: column; gap: 4px; font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); color: var(--muted); }
  .say input { all: unset; box-sizing: border-box; background: var(--bg); border-radius: 4px; padding: 6px 10px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); user-select: text; -webkit-user-select: text; }
  .say input:focus { outline: 1px solid var(--accent); }
  .bad { color: var(--err); }
  .link { color: var(--text); } .link:hover { text-decoration: underline; text-underline-offset: 3px; }
  .none { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; padding: 20px 8px; }
  .list > p { margin: 12px 8px; }
  button:disabled { opacity: 0.5; }
</style>
