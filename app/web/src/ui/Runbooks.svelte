<script lang="ts">
  import { onMount } from "svelte";
  import { app, label } from "../app.svelte";
  import { plural } from "../format";
  import { runbookBlanks } from "../runbooks";
  import { runbooks } from "../runbooks.svelte";

  let values: Record<string, string> = $state({});
  let where = $state(""); // "" is the tab in front, else a connection id
  let confirming = $state(false);
  let busy = $state(false);

  const current = $derived(runbooks.list.find((r) => r.id === runbooks.selected));
  const blanks = $derived(current ? runbookBlanks(current.steps) : []);
  const ready = $derived(!!current && blanks.every((b) => (values[b] ?? "").trim()) && !runbooks.running && !busy);
  const thisTab = $derived(app.current ? label(app.current, true).name : "This tab");
  const target = $derived(where ? app.connections.find((c) => c.id === where)?.name ?? "" : thisTab);
  $effect(() => { void runbooks.selected; values = {}; confirming = false; });
  onMount(() => { void runbooks.load(); });

  async function save() {
    try { busy = true; await runbooks.save(); }
    catch (e) { runbooks.problem = (e as Error).message; }
    finally { busy = false; }
  }
  async function remove(id: string) {
    try { busy = true; await runbooks.remove(id); confirming = false; }
    catch (e) { runbooks.problem = (e as Error).message; }
    finally { busy = false; }
  }
  async function run() {
    if (!current || !ready) return;
    try {
      busy = true;
      runbooks.message = "";
      runbooks.message = await app.runRunbook(current, values, where ? { kind: "conn", id: where } : { kind: "current" });
    } catch (e) { runbooks.message = (e as Error).message; }
    finally { busy = false; }
  }
</script>

<div class="runbooks">
  {#if runbooks.problem}<p class="bad" role="alert">{runbooks.problem}</p>{/if}

  {#if runbooks.editing}
    {@const d = runbooks.editing}
    <div class="bar"><b>{d.id ? "Edit runbook" : "New runbook"}</b><button onclick={() => runbooks.cancelEdit()}>Cancel</button></div>
    <label class="field">Name<input bind:value={d.name} placeholder="Deploy" spellcheck="false" autocomplete="off" /></label>
    <div class="steps">
      {#each d.steps as step, i (i)}
        <div class="step">
          <div class="line"><span class="ui">Step {i + 1}</span>{#if d.steps.length > 1}<button class="link" onclick={() => runbooks.removeStep(i)}>Remove</button>{/if}</div>
          <label class="field">Title<input bind:value={step.title} placeholder="Restart the app" spellcheck="false" autocomplete="off" /></label>
          <label class="field">Command<textarea rows="2" bind:value={step.command} placeholder={"docker restart {container}"} spellcheck="false" aria-label={`Step ${i + 1} command`}></textarea></label>
        </div>
      {/each}
    </div>
    <div class="row"><button class="b" onclick={() => runbooks.addStep()}>Add step</button></div>
    <p class="ui">Use <code>{'{name}'}</code> for a blank to fill in when running. Nothing is sent until you press Run.</p>
    <div class="row">
      <button class="b primary" disabled={busy || !d.name.trim() || !d.steps.some((s) => s.command.trim())} onclick={() => void save()}>Save runbook</button>
      <button class="b" onclick={() => runbooks.cancelEdit()}>Cancel</button>
    </div>
  {:else if current}
    {@const r = current}
    <div class="bar"><button onclick={() => (runbooks.selected = "")}>← All runbooks</button></div>
    <div class="head"><h2>{r.name}</h2><button class="link" onclick={() => runbooks.edit(r)}>Edit</button></div>
    <ol class="steps">
      {#each r.steps as step, i (step.id || i)}
        <li class="step"><span class="n">{i + 1}</span><div><div>{step.title || step.command}</div><code>{step.command}</code></div></li>
      {/each}
    </ol>
    {#if blanks.length}
      <div class="fields">
        <div class="ui">Fill in</div>
        {#each blanks as b (b)}
          <label class="field"><span>{'{'}{b}{'}'}</span><input bind:value={values[b]} aria-label={`Value for ${b}`} spellcheck="false" autocomplete="off" /></label>
        {/each}
      </div>
    {/if}
    <label class="field">Run on
      <select bind:value={where} aria-label="Where to run this runbook">
        <option value="">{thisTab}</option>
        {#each app.connections.filter((c) => c.protocol !== "rdp") as c (c.id)}<option value={c.id}>{c.folder ? `${c.folder}/${c.name}` : c.name}</option>{/each}
      </select>
    </label>
    <div class="row">
      <button class="b primary" disabled={!ready} onclick={() => void run()}>Run on {target || "this tab"}</button>
      {#if !confirming}<button class="b" onclick={() => (confirming = true)}>Delete</button>
      {:else}<span class="ui">Delete this runbook?</span><button class="b bad" disabled={busy} onclick={() => void remove(r.id)}>Delete</button><button class="b" onclick={() => (confirming = false)}>Keep</button>{/if}
    </div>
    {#if runbooks.running}
      <div class="status ui" role="status">Running step {runbooks.running.step} of {runbooks.running.total}: {runbooks.running.title}</div>
    {/if}
    {#if runbooks.message}<div class="status ui" role="status">{runbooks.message}</div>{/if}
    <p class="ui">Each step runs in order. Anything risky stops first and asks; Cancel there stops the runbook.</p>
  {:else}
    <div class="bar"><b>Runbooks</b><button onclick={() => runbooks.newRunbook()}>New runbook</button></div>
    {#if !runbooks.loaded}<p class="ui">Reading runbooks…</p>
    {:else if !runbooks.list.length}
      <p>No runbooks yet.</p>
      <p class="ui">Save a finished command as a step, or make one here. Fill in blanks when you run it, on this tab or another connection.</p>
    {:else}
      <div class="list" role="listbox" aria-label="Runbooks">
        {#each runbooks.list as r (r.id)}
          <button role="option" aria-selected="false" onclick={() => runbooks.select(r.id)}>
            <span>{r.name}</span><span class="ui">{plural(r.steps.length, "step")}</span>
          </button>
        {/each}
      </div>
    {/if}
    <p class="ui">To save a block as a step, hover a finished command and choose <b>Save as runbook</b>.</p>
  {/if}
</div>

<style>
  .runbooks { display: flex; flex-direction: column; gap: 12px; padding: 12px 16px; overflow-y: auto; min-height: 0; }
  .bar, .head, .line { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .bar b, .head h2 { margin: 0; font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); color: var(--text); }
  .bar button, .link { color: var(--text); }
  .link:hover, .bar button:hover { text-decoration: underline; text-underline-offset: 3px; }
  .field { display: flex; flex-direction: column; gap: 4px; font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); color: var(--muted); }
  input, textarea, select { all: unset; box-sizing: border-box; width: 100%; background: var(--bg); border-radius: 4px; padding: 6px 10px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); user-select: text; -webkit-user-select: text; }
  select { font-family: var(--ui); font-size: calc(12px * var(--k)); padding-right: 26px; display: block; }
  input:focus, textarea:focus, select:focus { outline: 1px solid var(--accent); outline-offset: -1px; }
  textarea { resize: vertical; min-height: calc(44px * var(--k)); white-space: pre-wrap; }
  .steps { display: flex; flex-direction: column; gap: 12px; margin: 0; padding: 0; list-style: none; }
  ol.steps { gap: 10px; }
  ol.steps .step { display: flex; gap: 10px; align-items: baseline; }
  ol.steps .n { color: var(--muted); font: 400 calc(12px * var(--k)) / 1 var(--mono); }
  ol.steps .step > div { min-width: 0; }
  ol.steps .step > div > div { color: var(--text); }
  ol.steps code { color: var(--sec); font-size: calc(12px * var(--k)); overflow-wrap: anywhere; white-space: pre-wrap; }
  .step { display: flex; flex-direction: column; gap: 6px; }
  .fields { display: flex; flex-direction: column; gap: 8px; }
  .status { color: var(--text); overflow-wrap: anywhere; }
  .list { display: flex; flex-direction: column; gap: 2px; margin: 0 -6px; }
  .list button { display: flex; justify-content: space-between; gap: 10px; width: 100%; padding: 6px 8px; border-radius: 4px; color: var(--text); font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); }
  .list button:hover, .list button:focus-visible { background: var(--l1); outline: none; }
  .bad { color: var(--err); } .b.bad { color: var(--err); border-color: var(--err); }
  .row { align-items: center; }
  p { margin: 0; }
</style>
