<script lang="ts">
  // An experiment beside the Terraform view: how big the plan is at a glance, what it destroys first, the rest grouped by
  // module, and each resource as before and after.
  import { onMount } from "svelte";
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import type { Frame } from "./Rows.svelte";
  import type { Source } from "./source";
  import type { Action, ChangeLine, Resource, TerraformPlan } from "./terraform";

  let { plan, source, frame, leave }: { plan: TerraformPlan; source: Source; frame: Frame; leave: () => void } = $props();

  let root: HTMLElement;
  let filtering = $state(false), filter = $state("");
  let shut: Set<string> = $state.raw(new Set()), open: Set<number> = $state.raw(new Set());
  onMount(() => {
    const seen = new ResizeObserver(() => frame.resized());
    seen.observe(root);
    return () => seen.disconnect();
  });

  const danger = (a: Action) => a === "destroy" || a === "replace";
  const kinds = [
    { action: "create", word: "added", sym: "+", cls: "add" },
    { action: "update", word: "changed", sym: "~", cls: "chg" },
    { action: "replace", word: "replaced", sym: "-/+", cls: "del" },
    { action: "destroy", word: "destroyed", sym: "-", cls: "del" },
  ] as const;
  const sym: Record<Action, string> = { destroy: "-", replace: "-/+", update: "~", create: "+", read: "<=", move: "→", import: "↓", forget: "×" };
  const cls = (a: Action) => (danger(a) ? "del" : a === "update" ? "chg" : a === "create" ? "add" : "");
  const moduleOf = (r: Resource) => r.address.match(/^((?:module\.[^.]+\.)*)/)![1].replace(/\.$/, "").replace(/module\./g, "") || "root module";
  const short = (r: Resource) => r.address.replace(/^(?:module\.[^.]+\.)*/, "");

  const words = $derived(filter.toLowerCase().split(/\s+/).filter(Boolean));
  const shown = $derived(plan.resources.map((r, i) => ({ r, i })).filter(({ r }) => words.every((w) => `${r.address} ${r.action}`.toLowerCase().includes(w))));
  const counted = $derived(kinds.map((k) => ({ ...k, n: plan.resources.filter((r) => r.action === k.action).length })).filter((k) => k.n));
  const total = $derived(counted.reduce((n, k) => n + k.n, 0));
  const groups = $derived.by(() => {
    const out: { name: string; items: { r: Resource; i: number }[] }[] = [];
    const risky = shown.filter(({ r }) => danger(r.action));
    if (risky.length) out.push({ name: "Destroyed or replaced", items: risky });
    const by = new Map<string, { r: Resource; i: number }[]>();
    for (const x of shown) if (!danger(x.r.action)) by.set(moduleOf(x.r), [...(by.get(moduleOf(x.r)) ?? []), x]);
    for (const [name, items] of by) out.push({ name, items });
    return out;
  });
  const rows = $derived(groups.flatMap((g) => (shut.has(g.name) && !words.length ? [] : g.items)));

  const flip = <T,>(set: Set<T>, x: T) => { const s = new Set(set); if (!s.delete(x)) s.add(x); return s; };
  const toggle = (i: number) => { if (getSelection()?.isCollapsed) open = flip(open, i); };
  // A closed module says what is inside, as the summary does.
  const tally = (items: { r: Resource }[]) => kinds.map((k) => ({ ...k, n: items.filter(({ r }) => r.action === k.action).length })).filter((k) => k.n);

  /** One line of a resource as before and after. Braces that only close a block are left out. */
  function side(c: ChangeLine) {
    if (c.key === undefined && /^[\]}),\s]*$/.test(c.value ?? "")) return;
    const key = c.key ?? "", v = c.value ?? "";
    if (c.before !== undefined && c.after !== undefined) return { key, before: c.before, after: c.after, changed: c.before !== c.after };
    if (c.op === "+") return { key, before: "", after: v, changed: true };
    if (c.op === "-") return { key, before: v, after: "", changed: true };
    return { key, before: v, after: v, changed: false };
  }
  const quiet = (v: string) => /^(\(known after apply\)|\(sensitive value\)|<sensitive>|null)$/.test(v) || /\{$|\[$/.test(v);

  export function search() { filtering = true; }
  export const lines = (from: number, to: number) => rows.slice(from, to + 1).map(({ r }) => r).sort((a, b) => a.from - b.from).map((r) => source.lines.slice(r.from, r.to + 1).join("\n")).join("\n");
  export const size = () => rows.length;
</script>

<div class="map" bind:this={root}>
  {#if filtering}
    <Bar bind:value={filter} label="filter resources" close={() => { filtering = false; filter = ""; leave(); }}>
      <span>{count(shown.length)} of {plural(plan.resources.length, "resource")}</span>
    </Bar>
  {/if}

  <div class="impact ui">
    <div class="meter" role="img" aria-label={counted.map((k) => `${k.n} ${k.word}`).join(", ")}>
      {#each counted as k (k.action)}<span class={k.cls} class:hatch={k.action === "replace"} style:flex-grow={k.n}></span>{/each}
    </div>
    <div class="legend">
      {#each counted as k (k.action)}<span class={k.cls}><b>{count(k.n)}</b> {k.word}</span>{/each}
      <span class="of">{plural(total, "resource")}</span>
    </div>
  </div>

  {#each groups as g (g.name)}
    {@const closed = shut.has(g.name) && !words.length}
    {@const risky = g.name === "Destroyed or replaced"}
    <section class="group">
      <button class="ghead ui" class:risky aria-expanded={!closed} onclick={() => (shut = flip(shut, g.name))}>
        <span class="twist" aria-hidden="true">{closed ? "▸" : "▾"}</span>
        <span class="gname">{g.name}</span>
        {#each tally(g.items) as k (k.action)}<span class={k.cls}>{k.sym} {count(k.n)}</span>{/each}
      </button>
      {#if !closed}
        {#each g.items as { r, i } (i)}
          {@const on = open.has(i)}
          <div class="res" data-i={rows.findIndex((x) => x.i === i)}>
            <button class="head" aria-expanded={on} onclick={() => toggle(i)}>
              <span class="twist" aria-hidden="true">{on ? "▾" : "▸"}</span>
              <span class="sym {cls(r.action)}">{sym[r.action]}</span>
              <span class="addr">{#if risky && moduleOf(r) !== "root module"}<span class="mod">{moduleOf(r)} · </span>{/if}{short(r)}</span>
              {#if r.forces.length}<span class="why">forces replacement: {r.forces.join(", ")}</span>
              {:else if r.action === "destroy"}<span class="why">{r.reason || "will be destroyed"}</span>{/if}
            </button>
            {#if on}
              <div class="diff">
                <span class="col ui">Attribute</span><span class="col ui">Before</span><span class="col ui">After</span>
                {#each r.changes as c (c.line)}
                  {@const x = side(c)}
                  {#if x}
                    <span class="k" style:padding-left="{Math.max(0, c.indent - 6)}ch">{x.key}</span>
                    <span class="v" class:gone={x.changed && r.action !== "create"} class:quiet={quiet(x.before)}>{x.before}</span>
                    <span class="v" class:new={x.changed} class:quiet={quiet(x.after)}>{x.after}{#if c.forces}<span class="why note">forces replacement</span>{/if}</span>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    </section>
  {/each}

  {#if !shown.length}<div class="none"><b>No resources match</b><div class="ui">{plural(plan.resources.length, "resource")} hidden.</div></div>{/if}
</div>

<style>
  .map { position: relative; }
  .ui { font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); letter-spacing: 0; }
  .add { color: var(--ansi-2); } .chg { color: var(--warn); } .del { color: var(--err); }

  .impact { margin-bottom: 16px; user-select: none; -webkit-user-select: none; }
  .meter { display: flex; gap: 2px; height: 6px; max-width: 480px; margin-bottom: 8px; }
  .meter span { height: 6px; flex-basis: 0; min-width: 6px; border-radius: 3px; background: currentColor; }
  .meter .hatch { background: repeating-linear-gradient(135deg, currentColor 0 3px, transparent 3px 5px); }
  .legend { display: flex; gap: 16px; flex-wrap: wrap; }
  .legend b { font-weight: 500; }
  .of { color: var(--muted); }

  .group { margin-bottom: 12px; }
  .ghead { position: relative; display: flex; gap: 12px; align-items: baseline; padding: 2px 0; color: var(--muted); }
  .ghead .gname { color: var(--text); font-weight: 500; }
  .ghead.risky .gname { color: var(--err); }
  .ghead:hover .twist { color: var(--text); }

  .res { position: relative; }
  .head { width: 100%; display: flex; align-items: baseline; gap: 2ch; text-align: left; font: inherit; line-height: var(--row); }
  .head:hover .twist { color: var(--text); }
  .twist { position: absolute; left: -16px; width: 16px; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .sym { flex: none; width: 3ch; user-select: none; -webkit-user-select: none; }
  .addr { min-width: 0; overflow-wrap: anywhere; color: var(--text); }
  .mod { color: var(--sec); }
  .why { color: var(--err); }
  .note { margin-left: 2ch; }

  .diff { display: grid; grid-template-columns: minmax(12ch, max-content) minmax(0, max-content) minmax(0, 1fr); column-gap: 3ch; margin: 4px 0 12px 5ch; line-height: var(--row); }
  .col { color: var(--muted); user-select: none; -webkit-user-select: none; }
  .k { color: var(--sec); white-space: pre; }
  .v { min-width: 0; overflow-wrap: anywhere; color: var(--body); border-radius: 3px; padding: 0 4px; margin: 0 -4px; }
  .v.gone { color: var(--err); text-decoration: line-through 1px; }
  .v.new { color: var(--text); background: var(--l1); }
  .v.quiet { color: var(--muted); text-decoration: none; }

  .none { padding: 8px 0; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); letter-spacing: 0; }
  .none b { font-weight: 500; color: var(--text); }
</style>
