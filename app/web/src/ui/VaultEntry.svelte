<script lang="ts">
  import { forward } from "../motion";
  import { onMount, untrack } from "svelte";
  import { commas, here, type Entry } from "../vault";
  import { vault, words } from "../vault.svelte";
  import { ask } from "../control";
  let { start }: { start: Entry } = $props();

  const first = untrack(() => start.uses[0]) ?? {}, fresh = $derived(!start.id);
  let env = $state(!!first.env), name = $state(untrack(() => start.name)), purpose = $state(untrack(() => start.purpose)), remote = $state(untrack(() => start.remote));
  let program = $state(first.program ?? "ssh"), hosts = $state((first.targets ?? []).join(", ")), variable = $state(first.env ?? ""), programs = $state((first.programs ?? []).join(", "));
  let secret = $state(""), replacing = $state(untrack(() => !start.id)), refused = $state(""), busy = $state(false), leaving = $state(false);
  let more = $state(untrack(() => start.uses.slice(1))); // added at prompts; here they can only be taken away
  // Reading a secret back takes the master password, and it goes away again by itself.
  let asking = $state(false), master = $state(""), shown = $state("");
  let form: HTMLElement;
  onMount(() => form.querySelector<HTMLInputElement>("input")!.focus());
  $effect(() => { if (!shown) return; const t = setTimeout(() => (shown = ""), 20_000); return () => clearTimeout(t); });

  const known = ["ssh", "sudo", "psql", "mysql"];
  const whole = () => JSON.stringify([env, name, purpose, remote, program, hosts, variable, programs, secret, more.length]);
  const before = whole();

  async function keep() {
    if (busy) return;
    busy = true; refused = "";
    const use = env ? { env: variable.trim(), programs: commas(programs) } : { program: program.trim(), path: program.trim() === first.program ? first.path : undefined, targets: commas(hosts.replace(/\bthis mac\b/gi, "localhost")) };
    const uses = !fresh && !env && !start.uses.length && !commas(hosts).length ? [] : [use, ...more];
    try {
      if (env && !use.env) throw new Error("give the variable a name");
      await vault.run("vault-save", { entry: { id: start.id, name, purpose, remote: !env && remote, uses }, secret: replacing ? secret : "" });
      vault.editing = undefined;
    } catch (e) { refused = words(e); }
    busy = false;
  }
  async function reveal() {
    if (busy) return;
    busy = true; refused = "";
    try { shown = await ask<string>("vault-reveal", { id: start.id, master }); asking = false; } catch (e) { refused = words(e); void vault.load(); }
    master = ""; busy = false;
  }
  function cancel() { if (asking) asking = false; else if (whole() !== before && !leaving) leaving = true; else vault.editing = undefined; }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && e.metaKey) { e.preventDefault(); void keep(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    else leaving = false;
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form {@attach forward} bind:this={form} {onkeydown} onsubmit={(e) => e.preventDefault()} autocomplete="off">
  <div class="fields">
    <h2>{fresh ? "New entry" : "Edit entry"}</h2>
    {#if fresh}
      <div class="kinds" role="radiogroup" aria-label="Type">
        <button type="button" role="radio" aria-checked={!env} onclick={() => (env = false)}>Password for a prompt</button>
        <button type="button" role="radio" aria-checked={env} onclick={() => (env = true)}>Secret for commands</button>
      </div>
    {/if}
    <label>Name<input bind:value={name} spellcheck="false" placeholder={env ? "meridian-db app user" : "Ops admin"} /></label>
    {#if env}<label>Variable name<input bind:value={variable} spellcheck="false" autocapitalize="off" placeholder="PGPASSWORD" /></label>{/if}
    <div class="label">{env ? "Value" : "Password"}
      {#if replacing}<input type="password" bind:value={secret} aria-label={env ? "Value" : "Password"} autocomplete="off" />
      {:else if shown}<pre class="shown">{shown}</pre><button type="button" class="link" onclick={() => (shown = "")}>Hide</button>
      {:else if asking}
        <div class="line"><input type="password" aria-label="Master password" placeholder="Master password" bind:value={master} {@attach (i) => i.focus()} onkeydown={(e) => { if (e.key === "Enter" && !e.metaKey) { e.preventDefault(); void reveal(); } }} /><button type="button" class="b" disabled={busy} onclick={reveal}>Show</button></div>
      {:else}
        <div class="line"><span class="hidden">Hidden</span><button type="button" class="b" onclick={() => (replacing = true)}>Replace</button><button type="button" class="b" onclick={() => (asking = true)}>Show…</button></div>
      {/if}
    </div>
    {#if env}
      <label>May be used with<input bind:value={programs} spellcheck="false" placeholder="psql, pg_dump" /></label>
    {:else}
      <div class="two">
        <label class="small">Program<input bind:value={program} list="programs" spellcheck="false" /></label>
        <label>Hosts<input bind:value={hosts} spellcheck="false" placeholder={program === "sudo" ? "this Mac" : "admin@10.20.8.14"} /></label>
      </div>
      <datalist id="programs">{#each known as k (k)}<option value={k}></option>{/each}</datalist>
      <p class="ui">Add more hosts with commas, or a range like 10.20.9.0/24. “localhost” is this Mac.</p>
    {/if}
    {#each more as u, i (i)}
      <div class="line also"><span>Also {u.env ? `${u.env} for ${u.programs?.join(", ")}` : `${u.program} on ${u.targets?.map(here).join(", ")}`}</span><button type="button" onclick={() => (more = more.filter((x) => x !== u))}>Remove</button></div>
    {/each}
    <label>What it is for<input bind:value={purpose} placeholder={env ? "The app role on the meridian database" : "Admin account on the ledger replica"} /></label>
    {#if env}<p class="ui">Relay passes it to one command at a time, in zsh on this Mac, and never writes it into the session or its history.</p>
    {:else}
      <label class="check"><input type="checkbox" bind:checked={remote} /> Allow on remote hosts</label>
      <p class="ui under">Also offer it inside sessions on these hosts, for example to sudo there. Those prompts can't be checked, so filling always needs ⌘⇧↵.</p>
    {/if}
  </div>
  <div class="end">
    {#if refused}<p class="bad" role="alert">{refused}</p>{/if}
    {#if leaving}<p role="alert">Your changes aren't saved. Press Cancel again to drop them.</p>{/if}
    <div class="row">
      <button type="button" class="b primary" disabled={busy} onclick={keep}>{busy ? "Saving…" : "Save"} <kbd>⌘↵</kbd></button>
      {#if !fresh}<button type="button" class="b" onclick={() => (vault.deleting = start)}>Delete entry</button>{/if}
      <button type="button" class="b" onclick={cancel}>Cancel <kbd>Esc</kbd></button>
    </div>
  </div>
</form>

<style>
  form { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .fields { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 16px 16px; display: flex; flex-direction: column; gap: 12px; }
  h2 { margin: 4px 0 0; font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); color: var(--text); }
  .kinds { display: flex; gap: 20px; }
  .kinds button { color: var(--muted); }
  .kinds button:hover, .kinds [aria-checked="true"] { color: var(--text); }
  .kinds [aria-checked="true"] { text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 2px; text-underline-offset: 6px; }
  label, .label { display: flex; flex-direction: column; gap: 4px; font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); color: var(--muted); min-width: 0; }
  input:not([type="checkbox"]), pre, .hidden { all: unset; box-sizing: border-box; width: 100%; min-width: 0; background: var(--bg); border-radius: 4px; padding: 6px 10px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); user-select: text; -webkit-user-select: text; }
  .hidden { color: var(--muted); user-select: none; -webkit-user-select: none; }
  ::placeholder { color: var(--muted); opacity: 0.8; }
  input:not([type="checkbox"]):focus { outline: 1px solid var(--accent); }
  .shown { white-space: pre-wrap; overflow-wrap: anywhere; }
  .line { display: flex; gap: 8px; align-items: center; }
  .also { justify-content: space-between; color: var(--text); } .also button { color: var(--muted); } .also button:hover { color: var(--text); }
  .two { display: flex; gap: 8px; } .two label { flex: 1; } .two .small { flex: 0 0 110px; }
  .check { flex-direction: row; align-items: center; gap: 8px; color: var(--text); }
  .link { color: var(--text); align-self: flex-start; } .link:hover { text-decoration: underline; text-underline-offset: 3px; }
  p { margin: 0; overflow-wrap: anywhere; color: var(--text); } p.ui { color: var(--muted); margin-top: -6px; } .under { padding-left: 22px; }
  .bad { color: var(--err); }
  .end { padding: 12px 16px; display: flex; flex-direction: column; gap: 10px; }
  button:disabled { opacity: 0.5; }
</style>
