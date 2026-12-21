<script lang="ts">
  import { onMount } from "svelte";
  import { copyText } from "../control";
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import type { Frame } from "./Rows.svelte";
  import type { Source } from "./source";
  import type { Action, OutputEntry, Resource, TerraformData } from "./terraform";

  let { data, source, frame, leave }: { data: TerraformData; source: Source; frame: Frame; leave: () => void } = $props();

  let open: Set<number> = $state.raw(new Set());
  let filtering = $state(false), filter = $state(""), only: Action | "" = $state("");
  let copied = $state(-1);
  let root: HTMLElement;

  onMount(() => {
    const seen = new ResizeObserver(() => frame.resized());
    seen.observe(root);
    return () => seen.disconnect();
  });

  const plan = $derived(data.kind === "plan" ? data : undefined);
  const words = $derived(filter.toLowerCase().split(/\s+/).filter(Boolean));

  const shownResources = $derived.by(() => {
    if (!plan) return [];
    return plan.resources.map((r, i) => ({ r, i })).filter(({ r }) => {
      if (only && r.action !== only) return false;
      if (!words.length) return true;
      const hay = `${r.address} ${r.type} ${r.name} ${r.action} ${r.forces.join(" ")}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  });

  const shownOutputs = $derived.by(() => {
    if (data.kind !== "outputs") return [];
    return data.entries.map((e, i) => ({ e, i })).filter(({ e }) => {
      if (!words.length) return true;
      const hay = `${e.name} ${e.value}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  });

  const allOpen = $derived(plan ? shownResources.length > 0 && shownResources.every(({ i }) => open.has(i)) : false);

  function toggle(i: number) {
    if (!getSelection()?.isCollapsed) return;
    const s = new Set(open);
    if (!s.delete(i)) s.add(i);
    open = s;
  }

  function toggleAll() {
    if (!plan) return;
    open = allOpen ? new Set() : new Set(shownResources.map(({ i }) => i));
  }

  function pickAction(a: Action) {
    only = only === a ? "" : a;
  }

  function copyOut(e: OutputEntry, i: number) {
    if (!getSelection()?.isCollapsed) return;
    void copyText(e.value);
    copied = i;
    setTimeout(() => { if (copied === i) copied = -1; }, 1500);
  }

  const badge: Record<Action, string> = {
    destroy: "destroy", replace: "replace", update: "change", create: "add",
    read: "read", move: "move", import: "import", forget: "forget",
  };
  const sym: Record<Action, string> = {
    destroy: "-", replace: "-/+", update: "~", create: "+",
    read: "<=", move: "→", import: "↓", forget: "×",
  };
  const special = (v: string) => v === "(known after apply)" || v === "(sensitive value)" || v === "<sensitive>";
  const splitAddr = (r: Resource) => {
    const idx = r.address.lastIndexOf(".");
    return idx >= 0 ? [r.address.slice(0, idx + 1), r.address.slice(idx + 1)] : ["", r.address];
  };

  export function search() { filtering = true; }
  export const lines = (from: number, to: number) => {
    if (plan) {
      const slice = shownResources.slice(from, to + 1);
      return slice.map(({ r }) => source.lines.slice(r.from, r.to + 1).join("\n")).join("\n\n");
    }
    const slice = shownOutputs.slice(from, to + 1);
    return slice.map(({ e }) => source.lines.slice(e.from, e.to + 1).join("\n")).join("\n");
  };
  export const size = () => (plan ? shownResources.length : shownOutputs.length);
</script>

<div class="tf" bind:this={root}>
  {#if filtering}
    <Bar bind:value={filter} label={plan ? "filter resources by name or type" : "filter outputs"} close={() => { filtering = false; filter = ""; leave(); }}>
      {#if plan}
        <span>{count(shownResources.length)} of {plural(plan.resources.length, "resource")}</span>
      {:else if data.kind === "outputs"}
        <span>{count(shownOutputs.length)} of {plural(data.entries.length, "output")}</span>
      {/if}
    </Bar>
  {/if}

  {#if plan}
    <div class="summary ui">
      <div class="counts">
        {#if plan.summary.applied}
          <span>Applied</span>
          <span class="add">{count(plan.summary.applied.add)} added</span>
          <span class="update">{count(plan.summary.applied.change)} changed</span>
          <span class:hot={plan.summary.applied.destroy > 0}>{count(plan.summary.applied.destroy)} destroyed</span>
        {:else}
          <button class="add" aria-pressed={only === "create"} onclick={() => pickAction("create")}>{count(plan.summary.add)} to add</button>
          <button class="update" aria-pressed={only === "update"} onclick={() => pickAction("update")}>{count(plan.summary.change)} to change</button>
          <button class:hot={plan.summary.destroy > 0} aria-pressed={only === "destroy"} onclick={() => pickAction("destroy")}>{count(plan.summary.destroy)} to destroy</button>
          {#if plan.summary.replace > 0}
            <button class="hot" aria-pressed={only === "replace"} onclick={() => pickAction("replace")}>{count(plan.summary.replace)} to replace</button>
          {/if}
        {/if}
        {#if only}<button class="quiet" onclick={() => (only = "")}>Show all</button>{/if}
      </div>
      <div class="tools">
        {#if shownResources.length > 0}<button class="quiet" onclick={toggleAll}>{allOpen ? "Close all" : "Open all"}</button>{/if}
      </div>
    </div>

    {#each plan.diagnostics as d (d.from)}
      <div class="diag {d.level}">
        <div class="ui">{d.level === "error" ? "Error" : "Warning"}</div>
        <pre>{d.lines.join("\n")}</pre>
      </div>
    {/each}

    {#if shownResources.length}
      <div class="list">
        {#each shownResources as { r, i }, idx (i)}
          {@const isOpen = open.has(i)}
          {@const [prefix, tail] = splitAddr(r)}
          <div class="res {r.action}" data-i={idx}>
            <button class="head" aria-expanded={isOpen} onclick={() => toggle(i)}>
              <span class="twist" aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
              <span class="tag {r.action}">{sym[r.action]} {badge[r.action]}</span>
              <span class="addr"><span class="prefix">{prefix}</span><span class="tail">{tail}</span></span>
              {#if r.forces.length}
                <span class="forces">forces replacement: {r.forces.join(", ")}</span>
              {/if}
              <span class="meta">{plural(r.changes.length, "line")}</span>
            </button>
            {#if isOpen}
              <div class="body">
                {#each r.changes as c (c.line)}
                  <div class="cl" class:ctx={c.context} class:add={c.op === "+"} class:del={c.op === "-"} class:chg={c.op === "~"} class:rep={c.op === "-/+" || c.op === "+/-"} style:padding-left="{c.indent}ch">
                    <span class="op">{c.op || " "}</span>
                    {#if c.key !== undefined}
                      <span class="k">{c.key}</span><span class="eq">=</span>
                      {#if c.before !== undefined && c.after !== undefined}
                        <span class="val before" class:spec={special(c.before)}>{c.before}</span>
                        <span class="arr">→</span>
                        <span class="val after" class:spec={special(c.after)} class:nullv={c.after === "null"}>{c.after}</span>
                      {:else}
                        <span class="val" class:spec={special(c.value ?? "")}>{c.value}</span>
                      {/if}
                    {:else}
                      <span class="val" class:spec={special(c.value ?? "")}>{c.value}</span>
                    {/if}
                    {#if c.forces}<span class="fnote"># forces replacement</span>{/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {:else if plan.resources.length}
      <div class="none"><b>No resources match</b><div class="ui">{plural(plan.resources.length, "resource")} hidden.</div></div>
    {/if}

    {#if plan.outputs.length}
      <div class="sec-head ui">Changes to outputs</div>
      <div class="outs">
        {#each plan.outputs as o (o.from)}
          <div class="out-row">
            <span class="op" class:add={o.op === "+"} class:del={o.op === "-"} class:chg={o.op === "~"}>{o.op || " "}</span>
            <span class="oname">{o.name}</span>
            <span class="oval">
              {#if o.before !== undefined && o.after !== undefined}
                <span class="before" class:spec={special(o.before)}>{o.before}</span>
                <span class="arr">→</span>
                <span class="after" class:spec={special(o.after)} class:nullv={o.after === "null"}>{o.after}</span>
              {:else}
                <span class:spec={o.sensitive || special(o.value)}>{o.value}</span>
              {/if}
            </span>
          </div>
        {/each}
      </div>
    {/if}

    {#if plan.appliedOutputs.length}
      <div class="sec-head ui">Outputs</div>
      <div class="outs-table">
        {#each plan.appliedOutputs as e, i (e.from)}
          <div class="ot-row">
            <div class="ot-name">{e.name}</div>
            <div class="ot-val" class:spec={e.sensitive} class:multi={e.multiline}>{e.value}</div>
            <button class="ot-act ui" onclick={() => copyOut(e, i)}>{copied === i ? "Copied" : "Copy"}</button>
          </div>
        {/each}
      </div>
    {/if}
  {:else if data.kind === "outputs"}
    <div class="summary ui">
      <div class="counts"><span>{plural(data.entries.length, "output")}</span></div>
    </div>
    {#if shownOutputs.length}
      <div class="outs-table">
        <div class="ot-head ui"><span>Name</span><span>Value</span></div>
        {#each shownOutputs as { e, i }, idx (i)}
          <div class="ot-row" data-i={idx}>
            <div class="ot-name">{e.name}</div>
            <div class="ot-val" class:spec={e.sensitive} class:multi={e.multiline}>{e.value}</div>
            <button class="ot-act ui" onclick={() => copyOut(e, i)}>{copied === i ? "Copied" : "Copy"}</button>
          </div>
        {/each}
      </div>
    {:else}
      <div class="none"><b>No outputs match “{filter}”</b><div class="ui">{plural(data.entries.length, "output")} hidden.</div></div>
    {/if}
  {/if}
</div>

<style>
  .tf { position: relative; }
  .summary { font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); letter-spacing: 0; display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 8px; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .counts { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .counts button, .quiet { color: inherit; }
  .counts button:hover, .quiet:hover { color: var(--text); }
  .counts [aria-pressed="true"] { color: var(--text); text-decoration: underline 1px var(--accent); text-underline-offset: 4px; }
  .add { color: var(--ansi-2) !important; }
  .update { color: var(--warn) !important; }
  .hot { color: var(--err) !important; font-weight: 500; }
  .tools { display: flex; gap: 16px; flex: none; }

  .diag { margin: 4px 0 12px; }
  .diag .ui { color: var(--warn); }
  .diag.error .ui { color: var(--err); }
  .diag pre { margin: 0; white-space: pre-wrap; word-break: break-word; font: inherit; color: var(--body); }

  .res { position: relative; }
  .head { width: 100%; display: flex; align-items: baseline; gap: 2ch; text-align: left; font: inherit; line-height: var(--row); }
  .twist { position: absolute; left: -16px; width: 16px; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .head:hover .twist, .head:hover .meta { color: var(--text); }
  .tag { flex: none; min-width: 11ch; white-space: pre; color: var(--sec); user-select: none; -webkit-user-select: none; }
  .tag.destroy, .tag.replace { color: var(--err); }
  .tag.update { color: var(--warn); }
  .tag.create { color: var(--ansi-2); }
  .addr { min-width: 0; overflow-wrap: anywhere; }
  .prefix { color: var(--sec); }
  .tail { color: var(--text); }
  .forces, .fnote { color: var(--err); }
  .fnote { margin-left: 1ch; user-select: none; -webkit-user-select: none; }
  .meta { margin-left: auto; flex: none; color: var(--muted); }

  .body { padding: 0 0 8px 13ch; overflow-x: auto; }
  .cl { display: flex; align-items: baseline; white-space: pre-wrap; word-break: break-word; line-height: var(--row); }
  .cl.ctx { color: var(--muted); }
  .op { width: 4ch; flex: none; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .cl.add .op, .op.add { color: var(--ansi-2); }
  .cl.del .op, .op.del, .cl.rep .op { color: var(--err); }
  .cl.chg .op, .op.chg { color: var(--warn); }
  .k { color: var(--text); }
  .eq, .arr { color: var(--muted); padding: 0 1ch; }
  .val { color: var(--body); }
  .cl.add .val { color: var(--ansi-2); }
  .cl.del .val { color: var(--err); }
  .before { color: var(--sec); }
  .after { color: var(--text); }
  .nullv { color: var(--err); }
  .spec { color: var(--muted) !important; }

  .sec-head { font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); letter-spacing: 0; margin: 16px 0 4px; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .outs { display: flex; flex-direction: column; }
  .out-row { display: flex; align-items: baseline; gap: 2ch; line-height: var(--row); }
  .oname { color: var(--text); min-width: 20ch; flex: none; }
  .oval { color: var(--body); white-space: pre-wrap; word-break: break-word; }

  .outs-table { display: flex; flex-direction: column; margin-left: -8px; }
  .ot-head, .ot-row { display: grid; grid-template-columns: minmax(140px, 240px) 1fr auto; gap: 16px; padding: 2px 8px; align-items: baseline; }
  .ot-head { color: var(--muted); user-select: none; -webkit-user-select: none; }
  .ot-row { border-radius: 3px; line-height: var(--row); }
  .ot-row:hover, .ot-row:focus-within { background: var(--l1); }
  .ot-name { color: var(--text); overflow-wrap: anywhere; }
  .ot-val { color: var(--body); overflow-wrap: anywhere; }
  .ot-val.multi { white-space: pre-wrap; }
  .ot-act { color: var(--muted); opacity: 0; }
  .ot-row:hover .ot-act, .ot-act:focus-visible { opacity: 1; }
  .ot-act:hover { color: var(--text); }

  .none { padding: 8px 0; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); letter-spacing: 0; }
  .none b { font-weight: 500; color: var(--text); }
</style>
