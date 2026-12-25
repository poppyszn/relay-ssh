<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { app } from "../app.svelte";
  import AwsVault from "./AwsVault.svelte";
  import { kinds, needs, ports, type AwsProfile, type KeptKey } from "../connections";
  import { ask } from "../control";
  import type { Connection } from "../session/session.svelte";
  let { start }: { start: Connection } = $props();

  const copyOf = (x: Connection): Connection => ({ ...x, tunnels: x.tunnels.map((t) => ({ ...t })) });
  const c = $state(copyOf(untrack(() => start)));
  const was = copyOf(untrack(() => start)); // what is saved
  const fresh = $derived(!start.id);
  let choices = $state({ keys: [] as string[], profiles: [] as AwsProfile[] });
  let says = $state({ run: "", settings: "", problem: "" }), refused = $state(""), tried = $state(false), open = $state(false), busy = $state(false);
  let form: HTMLElement;

  const folders = $derived([...new Set(app.connections.map((x) => x.folder).filter(Boolean))].sort());
  const jumps = $derived(app.connections.filter((x) => x.protocol === "ssh" && x.id !== c.id));
  const tunnels = $derived(app.connections.filter((x) => x.protocol === "tunnel"));
  function turnInto(kind: string) {
    if (c.port === (ports[c.protocol] ?? 0) || !c.port) c.port = ports[kind] ?? 0;
    if (c.jump && (kind === "postgres") !== (c.protocol === "postgres")) c.jump = "";
    if (kind === "tunnel") through = c.jump || (c.instance ? "aws" : c.command ? "own" : "");
    c.protocol = kind;
  }
  // What a tunnel goes through: a saved connection's id, an AWS instance, or a command.
  let through = $state(untrack(() => start.jump || (start.instance ? "aws" : start.command ? "own" : "")));
  function goThrough(v: string) {
    through = v;
    c.jump = v === "aws" || v === "own" ? "" : v;
    if (v !== "aws") c.instance = "";
    if (v !== "own") c.command = "";
  }
  const lacks = $derived(needs(c).filter((p) => app.missing.includes(p)));
  // One choice for how ssh signs in: the agent, a password, a key from the list, or another file.
  let other = $state(false);
  const way = $derived(c.auth !== "key" ? c.auth : other || !choices.keys.includes(c.key) ? "other" : c.key);
  function choose(v: string) {
    other = v === "other";
    c.auth = v === "agent" || v === "password" ? v : "key";
    c.key = c.auth !== "key" || other ? "" : v;
    if (other) void ask<string>("pick-key").then((p) => { if (p) c.key = p; });
  }

  // A key in a file of its own isn't in a backup. Relay's copy is.
  let kept = $state("");
  async function keepCopy() {
    const key = c.key;
    try {
      const k = await ask<KeptKey>("keep-key", { key });
      if (!choices.keys.includes(k.key)) choices.keys.unshift(k.key);
      if (was.key === key && was.id) was.key = k.key;
      other = false; c.key = k.key;
      const more = k.used.filter((n) => n !== start.name);
      kept = `Copied. Backups include it, and the original file stays.${more.length ? ` Also used now by ${more.join(", ")}.` : ""}`;
      await app.load();
    } catch (e) { refused = (e as Error).message; }
  }

  onMount(() => { void ask<typeof choices>("choices").then((x) => { choices = x; }); form.querySelector<HTMLInputElement>("input")!.focus(); });
  let asked = 0;
  $effect(() => {
    const body = $state.snapshot(c), n = ++asked;
    untrack(() => { refused = ""; });
    void ask<typeof says>("preview", body).then((r) => { if (n === asked) says = r; }, (e) => { if (n === asked) says = { run: "", settings: "", problem: e.message }; });
  });
  $effect(() => { const t = needs(c); const wait = setTimeout(() => void app.checkTools(t), 600); return () => clearTimeout(wait); });

  async function keep() {
    tried = true;
    if (busy || says.problem) return;
    busy = true;
    try { await ask("save", $state.snapshot(c)); await app.load(); app.editing = undefined; }
    catch (e) { refused = (e as Error).message; }
    busy = false;
  }
  const changed = () => JSON.stringify($state.snapshot(c)) !== JSON.stringify(was);
  let leaving = $state(false);
  function cancel() { if (changed() && !leaving) leaving = true; else app.editing = undefined; }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && e.metaKey) { e.preventDefault(); void keep(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    else leaving = false;
  }
  const words = { local: "Local", remote: "Remote", dynamic: "SOCKS" } as Record<string, string>;
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form bind:this={form} {onkeydown} onsubmit={(e) => e.preventDefault()} autocomplete="off">
  <div class="fields">
    <h2>{fresh ? "New connection" : "Edit connection"}</h2>
    <div class="kinds" role="radiogroup" aria-label="Type">
      {#each ["ssh", "ssm", "postgres", "tunnel", "command"] as k (k)}<button type="button" role="radio" aria-checked={c.protocol === k} onclick={() => turnInto(k)}>{kinds[k]}</button>{/each}
    </div>

    <label>Name<input bind:value={c.name} spellcheck="false" placeholder="db-prod-02" /></label>
    {#if c.protocol === "ssh"}
      <div class="two"><label>Host<input bind:value={c.host} spellcheck="false" placeholder="10.0.0.4 or db.example.com" /></label>
        {@render port("Port")}</div>
      <label>User<input bind:value={c.user} spellcheck="false" /></label>
      <label>Sign in with
        <select value={way} onchange={(e) => choose(e.currentTarget.value)}>
          <option value="agent">Your usual keys (ssh decides)</option>
          <option value="password">A password, typed when ssh asks</option>
          {#each choices.keys as k (k)}<option value={k}>{k}{k.startsWith("~") ? "" : " · managed by Relay"}</option>{/each}
          <option value="other">Another key file…</option>
        </select></label>
      {#if way === "other"}<label>Key file<input bind:value={c.key} spellcheck="false" placeholder="~/.ssh/id_ed25519" /></label>{/if}
      {#if c.auth === "key" && /^[~/]./.test(c.key)}<p class="ui">Backups don't include this file. <button type="button" class="link" onclick={keepCopy}>Keep a copy in Relay</button></p>
      {:else if kept && c.auth === "key"}<p class="ui" role="status">{kept}</p>{/if}
      <label>Jump host
        <select bind:value={c.jump}><option value="">None</option>{#each jumps as j (j.id)}<option value={j.id}>{j.alias}</option>{/each}</select></label>
      <div class="label">Port forwards
        {#each c.tunnels as t, i (t)}
          <div class="tunnel">
            <select aria-label="Direction" value={t.type} onchange={(e) => { t.type = e.currentTarget.value; if (t.type === "dynamic") t.target = ""; }}>{#each Object.keys(words) as w (w)}<option value={w}>{words[w]}</option>{/each}</select>
            <input aria-label="Listen on port" bind:value={t.listen} placeholder="5433" spellcheck="false" />
            {#if t.type !== "dynamic"}<span>→</span><input class="wide" aria-label="To" bind:value={t.target} placeholder="localhost:5432" spellcheck="false" />{/if}
            <button type="button" onclick={() => (c.tunnels = c.tunnels.filter((x) => x !== t))} aria-label={`Remove forward ${i + 1}`}>Remove</button>
          </div>
        {/each}
        <button type="button" class="link" onclick={() => c.tunnels.push({ type: "local", listen: "", target: "" })}>Add forward</button>
      </div>
      <label class="check"><input type="checkbox" bind:checked={c.forwardAgent} /> Let the server use your ssh agent</label>
    {:else if c.protocol === "postgres"}
      <label>Goes through
        <select bind:value={c.jump}><option value="">Nothing, straight to the server</option>{#each tunnels as t (t.id)}<option value={t.id}>{t.name}, port {t.port}</option>{/each}</select></label>
      {#if c.jump}<p class="ui">Relay turns this tunnel on first when it is off.</p>
      {:else}<div class="two"><label>Host<input bind:value={c.host} spellcheck="false" placeholder="localhost or db.example.com" /></label>
        {@render port("Port")}</div>{/if}
      <label>User<input bind:value={c.user} spellcheck="false" /></label>
      <label>Database<input bind:value={c.database} spellcheck="false" placeholder="orders" /></label>
      <label class="check"><input type="checkbox" bind:checked={c.writes} /> Allow changes here</label>
      <p class="ui">{c.writes ? "Statements that change data run." : "psql asks the database to refuse every change."}</p>
    {:else if c.protocol === "tunnel"}
      <label>Goes through
        <select value={through} onchange={(e) => goThrough(e.currentTarget.value)}><option value="" disabled>Choose…</option>{#each jumps as j (j.id)}<option value={j.id}>{j.alias}</option>{/each}<option value="aws">An AWS instance</option><option value="own">A command of your own</option></select></label>
      {#if through === "aws"}{@render aws()}
      {:else if through === "own"}
        <label>Command<textarea bind:value={c.command} rows="3" spellcheck="false" placeholder="./tunnel.sh staging"></textarea></label>
        <p class="ui">Runs in your login shell. It has to keep running, and to open the port below.</p>
      {/if}
      {#if through !== "own"}<label>Leads to<input bind:value={c.target} spellcheck="false" placeholder="db.internal:5432, as seen from there" /></label>{/if}
      {@render port("Port on this Mac")}
    {:else if c.protocol === "ssm"}
      {@render aws()}
    {:else}
      <label>Command<textarea bind:value={c.command} rows="3" spellcheck="false" placeholder="tsh ssh ops@stg-control-1"></textarea></label>
      <p class="ui">Runs in your login shell on this Mac, as if you had typed it.</p>
    {/if}
    <label>Folder<input bind:value={c.folder} list="folders" spellcheck="false" placeholder="None" /></label>
    <datalist id="folders">{#each folders as f (f)}<option value={f}></option>{/each}</datalist>
    {#if c.protocol !== "tunnel"}
    <label>Blocks and views
      <select bind:value={c.blocks}><option value="">{c.protocol === "postgres" ? "On" : "Ask when it opens"}</option>{#if c.protocol !== "postgres" || c.blocks === "on"}<option value="on">Always on</option>{/if}<option value="off">Off, a plain terminal</option></select></label>
    <label class="check"><input type="checkbox" bind:checked={c.production} /> Production: the assistant always asks, and needs ⌘⇧↵</label>
    {#if !c.production && !(c.protocol === "postgres" && c.writes)}<label>Assistant's commands here
      <select bind:value={c.approvals}><option value="">Always ask first</option><option value="reads">Run without asking if they only read</option></select></label>{/if}
    {/if}

    <div class="label">Relay will run<pre>{says.run || " "}</pre></div>
    {#if says.settings}
      <button type="button" class="link" aria-expanded={open} onclick={() => (open = !open)}>{open ? "Hide settings" : "Show settings"}</button>
      {#if open}<pre>{says.settings}</pre>{/if}
    {/if}
    {#if lacks.length}<p class="bad">Not found: {lacks.join(", ")} <button type="button" class="link" onclick={() => app.checkTools(needs(c), true)}>Check again</button></p>{/if}
  </div>

  <div class="end">
    {#if refused || (tried && says.problem)}<p class="bad" role="alert">{(refused || says.problem).replace(/^[a-z]/, (x) => x.toUpperCase())}</p>{/if}
    {#if leaving}<p role="alert">Your changes aren't saved. Press Cancel again to drop them.</p>{/if}
    <div class="row">
      <button type="button" class="b primary" onclick={keep}>Save <kbd>⌘↵</kbd></button>
      {#if !fresh}<button type="button" class="b" onclick={() => (app.deleting = start)}>Delete</button>{/if}
      <button type="button" class="b" onclick={cancel}>Cancel <kbd>Esc</kbd></button>
    </div>
  </div>
</form>

{#snippet port(label: string)}<label class="small">{label}<input type="text" inputmode="numeric" value={c.port || ""} oninput={(e) => (c.port = +e.currentTarget.value.replace(/\D/g, "").slice(0, 5))} /></label>{/snippet}
{#snippet aws()}
      <label>Instance<input bind:value={c.instance} spellcheck="false" placeholder="i-0a1b2c3d4e5f67890" /></label>
      <label>AWS profile<input bind:value={c.awsProfile} list="aws-profiles" spellcheck="false" placeholder="default" /></label>
      <datalist id="aws-profiles">{#each choices.profiles as p (p.name)}<option value={p.name}></option>{/each}</datalist>
      <AwsVault profile={c.awsProfile} />
      <label>Region<input bind:value={c.region} spellcheck="false" placeholder="the profile's own" /></label>
{/snippet}

<style>
  form { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .fields { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 16px 16px; display: flex; flex-direction: column; gap: 12px; }
  h2 { margin: 4px 0 0; font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); color: var(--text); }
  .kinds { display: flex; flex-wrap: wrap; gap: 8px 16px; }
  .kinds button { color: var(--muted); position: relative; }
  .kinds button:hover, .kinds [aria-checked="true"] { color: var(--text); }
  .kinds [aria-checked="true"] { text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 2px; text-underline-offset: 6px; }
  label, .label { display: flex; flex-direction: column; gap: 4px; font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); color: var(--muted); min-width: 0; }
  input:not([type="checkbox"]), select, textarea, pre { all: unset; box-sizing: border-box; width: 100%; min-width: 0; background: var(--bg); border-radius: 4px; padding: 6px 10px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); user-select: text; -webkit-user-select: text; }
  ::placeholder { color: var(--muted); opacity: 0.8; }
  textarea { white-space: pre-wrap; overflow-wrap: anywhere; resize: none; }
  select { font-family: var(--ui); background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(-45deg, transparent 50%, var(--muted) 50%); background-size: 4px 4px; background-position: right 14px center, right 10px center; background-repeat: no-repeat; padding-right: 26px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap; }
  input:not([type="checkbox"]):focus, select:focus, textarea:focus { outline: 1px solid var(--accent); }
  pre { font-size: calc(12px * var(--k)); line-height: calc(18px * var(--k)); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--body); }
  .two { display: flex; gap: 8px; } .two label { flex: 1; } .two .small { flex: 0 0 90px; }
  .tunnel { display: flex; gap: 6px; align-items: center; }
  .tunnel select { width: 88px; flex: none; } .tunnel input { width: 70px; flex: none; } .tunnel .wide { flex: 1; width: 0; }
  .tunnel button:hover { color: var(--text); }
  .check { flex-direction: row; align-items: center; gap: 8px; color: var(--text); }
  .link { color: var(--text); align-self: flex-start; font-size: calc(12px * var(--k)); }
  .link:hover { text-decoration: underline; text-underline-offset: 3px; }
  p { margin: 0; overflow-wrap: anywhere; color: var(--text); } p.ui { color: var(--muted); margin-top: -6px; }
  .bad { color: var(--err); }
  .end { padding: 12px 16px; display: flex; flex-direction: column; gap: 10px; }
</style>
