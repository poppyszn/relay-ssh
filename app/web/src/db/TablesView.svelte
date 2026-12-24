<script lang="ts">
  // A Postgres tab as its tables: which there are, a page of rows, and a box for a query. The prompt is underneath.
  import { onMount, untrack } from "svelte";
  import { app } from "../app.svelte";
  import { count, plural } from "../format";
  import { fade } from "../motion";
  import type { Session } from "../session/session.svelte";
  import type { Frame } from "../views/Rows.svelte";
  import { show, type Shown } from "../views/show.svelte";
  import TableView from "../views/TableView.svelte";
  import { cells } from "./cells";
  import { ident, ops, PAGE, type Filter, type Op, type Relation } from "./sql";
  import { same } from "./tables.svelte";
  let { session: s, active, top }: { session: Session; active: boolean; top: number } = $props();

  const d = $derived(s.tables!);
  let page: HTMLElement, finder: HTMLInputElement, list: HTMLElement, box: HTMLTextAreaElement | undefined = $state(), out: HTMLElement | undefined = $state();
  let frame: Frame | undefined = $state.raw(), find = $state(""), draft: Filter[] = $state([]);
  const found = $derived(d.tables.filter((t) => `${t.schema}.${t.name}`.toLowerCase().includes(find.trim().toLowerCase())));
  const grid = $derived(cells(d.fields, d.rows));
  const applied = $derived(JSON.stringify(d.look.filters) === JSON.stringify(draft));
  const first = $derived(d.look.page * PAGE + 1);

  onMount(() => {
    frame = s.frameIn(page, () => {});
    s.toField = () => (d.page === "query" && box ? box : list).focus({ preventScroll: true });
    void d.open();
    if (active && !app.covered) s.focus();
    s.toFind = () => finder.focus();
    return () => { s.toField = s.toFind = undefined; };
  });
  // The filters being written belong to the table on screen.
  $effect(() => { void d.table; untrack(() => (draft = d.look.filters.map((f) => ({ ...f })))); });
  $effect(() => { void [d.table, d.look, d.page]; if (page) page.scrollTop = 0; });

  const bare = (o: Op) => o === "none" || o === "some";
  const apply = () => { draft = draft.filter((f) => bare(f.op) || f.value !== ""); void d.see({ filters: draft.map((f) => ({ ...f })) }); };
  function add() { draft = [...draft, { column: d.fields[0].name, op: "is", value: "" }]; requestAnimationFrame(() => page.querySelector<HTMLElement>(".filter:last-of-type select")?.focus()); }
  function drop(i: number) { draft = draft.filter((_, k) => k !== i); if (d.look.filters.length > draft.length) apply(); }

  function move(e: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (step) {
      e.preventDefault();
      const at = found.findIndex((t) => d.table && same(t, d.table)), to = found[Math.max(0, Math.min(found.length - 1, at < 0 ? 0 : at + step))];
      if (to) { void d.pick(to); requestAnimationFrame(() => list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" })); }
    } else if (e.key === "Enter" && found[0] && !d.table) { e.preventDefault(); void d.pick(found[0]); }
    else if (e.key === "Escape" && find) { e.preventDefault(); find = ""; }
  }
  function write() {
    d.page = "query";
    if (!d.text && d.table) d.text = `SELECT * FROM ${/^[a-z_][a-z0-9_]*$/.test(d.table.name) && d.table.schema === "public" ? d.table.name : `${ident(d.table.schema)}.${ident(d.table.name)}`} LIMIT 100;`;
    requestAnimationFrame(() => box?.focus());
  }

  // What a query gave is drawn as its block at the prompt would be.
  $effect(() => {
    const r = d.result, el = out, f = frame;
    if (!r || !el || !f) return;
    let now: Shown | undefined, gone = false;
    const original = () => { const p = document.createElement("pre"); p.textContent = r.pieces.map((x) => x.text).join("\n") || "Done. Nothing was printed."; p.className = r.exitCode ? "wrong" : ""; el.replaceChildren(p); };
    untrack(() => { if (r.exitCode) original(); else show(r, "table", f, () => s.focus(), (v) => { if (gone) v?.remove(); else if (v) { now = v; el.replaceChildren(v.el); } else original(); }, () => gone); });
    return () => { gone = true; now?.remove(); el.replaceChildren(); };
  });
  const about = (t: Relation) => (t.kind === "view" ? "view" : t.about >= 0 ? `~${count(t.about)}` : "");
</script>

<div class="data" style:top="{top}px" {@attach fade}>
  <nav aria-label="Tables">
    <label class="base"><span class="ui">Database</span><select aria-label="Database" value={d.database} disabled={!!d.busy} onchange={(e) => { const to = e.currentTarget.value; e.currentTarget.value = d.database; void d.use(to); }}>
      {#each d.databases.includes(d.database) ? d.databases : [d.database, ...d.databases] as name (name)}<option value={name}>{name}</option>{/each}</select></label>
    <input class="find" bind:this={finder} bind:value={find} aria-label="Find a table" placeholder="Find a table" spellcheck="false" autocomplete="off" onkeydown={move} />
    <div class="list" role="listbox" aria-label="Tables" tabindex="0" bind:this={list} onkeydown={move}>
      {#each found as t, i (`${t.schema}.${t.name}`)}
        {#if t.schema !== "public" && t.schema !== found[i - 1]?.schema}<div class="ui schema">{t.schema}</div>{/if}
        <button role="option" tabindex="-1" aria-selected={!!d.table && same(t, d.table)} title={`${t.schema}.${t.name}${t.about >= 0 ? `, about ${plural(t.about, "row")}` : ""}`} onclick={() => { void d.pick(t); list.focus({ preventScroll: true }); }}><span>{t.name}</span><span class="ui">{about(t)}</span></button>
      {:else}<div class="ui none">{d.loaded ? (find ? "No table is called that" : "There are no tables here") : d.busy ? "Reading…" : ""}</div>{/each}
    </div>
  </nav>

  <section>
    <div class="top ui">
      <div class="pages" role="radiogroup" aria-label="Show">
        <button role="radio" aria-checked={d.page === "rows"} onclick={() => (d.page = "rows")}>{d.table?.name ?? "Rows"}</button>
        <button role="radio" aria-checked={d.page === "query"} onclick={write}>Query</button>
      </div>
      <span class="end" aria-live="polite">{#if d.busy}Working… <button onclick={() => d.stop()}>Stop</button>{/if}</span>
      <button disabled={!!d.busy} onclick={() => void d.open(true)}>Refresh</button>
    </div>
    {#if d.problem}<p class="wrong" role="alert">{d.problem}</p>{/if}

    {#if d.page === "query"}
      <div class="write">
        <textarea bind:this={box} bind:value={d.text} rows="5" aria-label="Query" placeholder="SELECT …" spellcheck="false" autocomplete="off"
          onkeydown={(e) => { if (e.metaKey && e.key === "Enter") { e.preventDefault(); e.stopPropagation(); void d.ran(); } }}></textarea>
        <div class="row"><button class="b primary" disabled={!d.text.trim() || !!d.busy} onclick={() => void d.ran()}>Run <kbd>⌘↵</kbd></button><span class="ui">Runs at the prompt of this tab, as typed.</span></div>
      </div>
    {:else if d.fields.length}
      <form class="filters ui" onsubmit={(e) => { e.preventDefault(); apply(); }}>
        {#each draft as f, i (i)}
          <div class="filter">
            <select aria-label="Column" bind:value={f.column}>{#each d.fields as c (c.name)}<option value={c.name}>{c.name}</option>{/each}</select>
            <select aria-label="Condition" bind:value={f.op}>{#each Object.entries(ops) as [id, words] (id)}<option value={id}>{words}</option>{/each}</select>
            {#if !bare(f.op)}<input aria-label="Value" bind:value={f.value} spellcheck="false" autocomplete="off" />{/if}
            <button type="button" aria-label="Remove this filter" title="Remove this filter" onclick={() => drop(i)}>✕</button>
          </div>
        {/each}
        <button type="button" class="add" onclick={add}>+ Filter</button>
        {#if draft.length}<button class="b" disabled={applied || !!d.busy}>Apply <kbd>↵</kbd></button>{/if}
      </form>
    {/if}

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="page" bind:this={page} class:waits={!!d.busy}>
      {#if d.page === "query"}<div class="out" bind:this={out}></div>
      {:else if d.fields.length && frame}
        {#key d.rows}<TableView table={grid.table} source={grid.source} empty={grid.empty} {frame} leave={() => s.focus()} sorting={{ by: d.fields.findIndex((f) => f.name === d.look.sort?.column), down: !!d.look.sort?.down, pick: (c) => void d.sort(d.fields[c].name) }} />{/key}
        {#if !d.rows.length && !d.busy}<p class="ui">{d.look.filters.length ? "No rows match these filters." : d.look.page ? "There are no more rows." : "This table is empty."}</p>{/if}
      {:else if !d.busy && !d.problem && d.loaded}<p class="ui">Choose a table on the left, or write a query.</p>{/if}
    </div>
    {#if d.page === "rows" && d.fields.length && (d.rows.length || d.look.page)}
      <div class="foot ui">
        <span>{d.rows.length ? `Rows ${count(first)} to ${count(first + d.rows.length - 1)}` : ""}{!d.look.filters.length && d.table && d.table.about > d.rows.length ? ` of about ${count(d.table.about)}` : ""}</span>
        <span class="end"></span>
        <button disabled={!d.look.page || !!d.busy} onclick={() => void d.see({ page: d.look.page - 1 })}>← Previous</button>
        <button disabled={!d.more || !!d.busy} onclick={() => void d.see({ page: d.look.page + 1 })}>Next →</button>
      </div>
    {/if}
  </section>
</div>

<style>
  .data { position: absolute; inset: 0; display: flex; background: var(--bg); z-index: 2; font: 400 calc(12px * var(--k)) / calc(18px * var(--k)) var(--ui); }
  nav { flex: 0 0 clamp(140px, 26%, 240px); display: flex; flex-direction: column; gap: 8px; padding: 8px 0 12px 16px; min-height: 0; }
  .base { display: flex; flex-direction: column; gap: 4px; }
  select, input, textarea { all: unset; box-sizing: border-box; min-width: 0; background: var(--l1); border-radius: 4px; padding: 5px 8px; color: var(--text); user-select: text; -webkit-user-select: text; }
  select { padding-right: 22px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(-45deg, transparent 50%, var(--muted) 50%); background-size: 4px 4px; background-position: right 12px center, right 8px center; background-repeat: no-repeat; }
  select:focus-visible, input:focus, textarea:focus { outline: 1px solid var(--accent); }
  input::placeholder, textarea::placeholder { color: var(--muted); }
  .list { flex: 1; min-height: 0; overflow-y: auto; outline: none; }
  .list button { width: 100%; display: flex; justify-content: space-between; gap: 8px; padding: 4px 8px; border-radius: 4px; color: var(--body); font: 400 calc(12px * var(--k)) / calc(18px * var(--k)) var(--mono); text-align: left; }
  .list button > :first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .list .ui { flex: none; }
  .list button:hover, .list [aria-selected="true"] { background: var(--l1); color: var(--text); }
  .list:focus-visible [aria-selected="true"], .list:focus [aria-selected="true"] { box-shadow: inset 2px 0 var(--accent); }
  .schema { padding: 10px 8px 2px; } .none { padding: 4px 8px; }
  section { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .top { flex: none; display: flex; align-items: center; gap: 16px; padding: 8px 24px 8px 24px; }
  .top button:hover:not(:disabled), .foot button:hover:not(:disabled), .filters button:hover:not(:disabled) { color: var(--text); }
  .pages { display: flex; gap: 16px; min-width: 0; } .pages button { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pages [aria-checked="true"] { color: var(--text); text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 2px; text-underline-offset: 6px; }
  .end { margin-left: auto; } .end button { color: var(--text); margin-left: 8px; }
  .filters { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 0 24px 8px; }
  .filter { display: flex; gap: 4px; align-items: center; } .filter select { max-width: 160px; } .filter input { width: 160px; font-family: var(--mono); } .filter button { padding: 4px; }
  .add { color: var(--text); }
  .write { flex: none; padding: 0 24px 8px; display: flex; flex-direction: column; gap: 8px; } .row { align-items: center; gap: 12px; }
  textarea { width: 100%; min-height: calc(64px * var(--k)); max-height: 40vh; resize: vertical; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); }
  .page { padding: 4px 24px 16px; cursor: default; transition: opacity 0.15s 0.25s; } .waits { opacity: 0.6; }
  .page p { margin: 8px 0; }
  .out :global(pre) { margin: 0; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--body); user-select: text; -webkit-user-select: text; } .out :global(pre.wrong), .wrong { color: var(--err); }
  .wrong { margin: 0; padding: 0 24px 8px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); user-select: text; -webkit-user-select: text; }
  .foot { flex: none; display: flex; gap: 16px; padding: 8px 24px 10px; }
  button:disabled { opacity: 0.5; }
</style>
