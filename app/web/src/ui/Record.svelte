<script lang="ts">
  // What each agent ran, the newest first. An entry opens the block or the line it is about.
  import { app } from "../app.svelte";
  import { agents } from "../agent/agents";
  import { ledger } from "../agent/ledger.svelte";
  import { onlyReads, outcome, sum, type Entry } from "../agent/ledger";
  import Mark from "../agent/Mark.svelte";
  import { count } from "../format";

  let text = $state(""), hide = $state(false), most = $state(200);
  const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const hits = $derived.by(() => {
    const q = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return ledger.entries.filter((e) => !(hide && onlyReads(e)) && q.every((w) => `${e.what} ${e.where} ${e.more} ${outcome(e).how} ${outcome(e).state} ${e.says.map((s) => s.text).join(" ")}`.toLowerCase().includes(w)));
  });
  const shown = $derived(hits.slice(-most));
  const runs = $derived(ledger.runs.map((r) => ({ r, all: ledger.entries.filter((e) => e.run === r.id), list: shown.filter((e) => e.run === r.id).reverse() })).filter((x) => x.list.length).sort((a, b) => b.list[0].at - a.list[0].at));
  const says = (e: Entry) => e.says.filter((s) => s.text !== "Only reads");
</script>

<div class="bar">
  <input bind:value={text} aria-label="Search what agents ran" placeholder="Search" spellcheck="false" autocomplete="off" />
  <button class="ui" onclick={() => (hide = !hide)}>{hide ? "Show what only reads" : "Hide what only reads"}</button>
  <button class="ui" disabled={!ledger.entries.length} onclick={() => ledger.clear()}>Clear</button>
</div>
{#each runs as { r, all, list } (r.id)}
  <section aria-label={agents[r.agent].name}>
    <h3 class="ui"><Mark of={r.agent} /><b>{agents[r.agent].name}</b><span class="in">{r.tab ? [r.place, r.folder].filter(Boolean).join(" · ") : "in the sidebar"}</span><span class="sum">{sum(all)}</span></h3>
    {#each list as e (e.id)}{@const o = outcome(e)}{@const there = app.canShow(r, e)}
      <button class="entry" disabled={!there} title={there ? "Show it" : "It can't be shown any more"} onclick={() => app.showEntry(r, e)}>
        <span class="ui">{clock(e.at)}</span>
        <span class="mid"><code class:gone={e.state === "refused"}>{e.what}</code>
          {#if e.where || e.helper || e.more}<span class="ui sub">{[e.where, e.helper ? "by a helper" : "", e.more].filter(Boolean).join(" · ")}</span>{/if}
          {#each says(e) as s, i (i)}<span class="ui sub" class:danger={s.danger && e.state !== "refused"}>{s.text}</span>{/each}</span>
        <span class="ui end">{o.how}{#if o.state}{" · "}<span class:bad={o.bad}>{o.state}</span>{/if}</span>
      </button>
    {/each}
  </section>
{:else}
  <div class="ui">{ledger.entries.length ? "Nothing matches." : "No agent has run anything yet."}</div>
{/each}
{#if hits.length > most}<button class="ui more" onclick={() => (most += 400)}>Show earlier · {count(hits.length - most)}</button>{/if}
<p class="ui">Claude Code, Antigravity and the sidebar's assistant, when they run in Relay. It is kept in memory only, and is gone when Relay quits.</p>

<style>
  .bar { display: flex; align-items: center; gap: 16px; }
  .bar > input { all: unset; flex: 1; min-width: 0; background: var(--bg); border-radius: 4px; padding: 6px 10px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); user-select: text; -webkit-user-select: text; }
  .bar > input:focus { outline: 1px solid var(--accent); } .bar > input::placeholder { color: var(--muted); }
  .bar button:not(:disabled):hover, .more:hover { color: var(--text); } .bar button:disabled { opacity: 0.5; }
  section { display: flex; flex-direction: column; }
  h3 { margin: 0 0 4px; display: flex; align-items: center; gap: 6px; font-weight: 400; } h3 b { font-weight: 500; color: var(--text); flex: none; }
  .in { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .sum { margin-left: auto; flex: none; }
  .entry { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; gap: 12px; align-items: baseline; padding: 4px 8px; margin: 0 -8px; border-radius: 4px; color: var(--text); text-align: left; }
  .entry:not(:disabled):hover { background: var(--l1); }
  .mid { display: flex; flex-direction: column; min-width: 0; }
  code { font: 400 calc(12px * var(--k)) / calc(18px * var(--k)) var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .gone { color: var(--muted); text-decoration: line-through; }
  .sub { overflow-wrap: anywhere; } .end { white-space: nowrap; } .danger, .bad { color: var(--err); }
  .more { align-self: flex-start; } p { margin: 0; }
</style>
