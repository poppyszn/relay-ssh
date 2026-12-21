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
          <span class="label">Applied</span>
          <span class="pill add">{count(plan.summary.applied.add)} added</span>
          <span class="pill update">{count(plan.summary.applied.change)} changed</span>
          <span class="pill destroy" class:hot={plan.summary.applied.destroy > 0}>{count(plan.summary.applied.destroy)} destroyed</span>
        {:else}
          <button class="pill add" class:on={only === "create"} onclick={() => pickAction("create")}>{count(plan.summary.add)} to add</button>
          <button class="pill update" class:on={only === "update"} onclick={() => pickAction("update")}>{count(plan.summary.change)} to change</button>
          <button class="pill destroy" class:hot={plan.summary.destroy > 0} class:on={only === "destroy"} onclick={() => pickAction("destroy")}>{count(plan.summary.destroy)} to destroy</button>
          {#if plan.summary.replace > 0}
            <button class="pill replace hot" class:on={only === "replace"} onclick={() => pickAction("replace")}>{count(plan.summary.replace)} to replace</button>
          {/if}
        {/if}
        {#if only}<button class="clear" onclick={() => (only = "")}>Show all</button>{/if}
      </div>
      <div class="tools">
        {#if !filtering}<button onclick={() => (filtering = true)}>Filter</button>{/if}
        {#if shownResources.length > 0}<button onclick={toggleAll}>{allOpen ? "Collapse all" : "Expand all"}</button>{/if}
      </div>
    </div>

    {#each plan.diagnostics as d (d.from)}
      <div class="diag {d.level}">
        <div class="diag-head ui">{d.level === "error" ? "Error" : "Warning"}</div>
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
              <span class="twist">{isOpen ? "▾" : "▸"}</span>
              <span class="tag {r.action}"><span class="sym">{sym[r.action]}</span> {badge[r.action]}</span>
              <span class="addr"><span class="prefix">{prefix}</span><span class="tail">{tail}</span></span>
              {#if r.forces.length}
                <span class="forces ui">forces replacement: <code>{r.forces.join(", ")}</code></span>
              {/if}
              <span class="meta ui">{plural(r.changes.length, "line")}</span>
            </button>
            {#if isOpen}
              <div class="body">
                {#each r.changes as c (c.line)}
                  <div class="cl" class:ctx={c.context} class:add={c.op === "+"} class:del={c.op === "-"} class:chg={c.op === "~"} class:rep={c.op === "-/+" || c.op === "+/-"} style:padding-left="{c.indent}ch">
                    <span class="op">{c.op || " "}</span>
                    {#if c.key !== undefined}
                      <span class="k">{c.key}</span><span class="eq"> = </span>
                      {#if c.before !== undefined && c.after !== undefined}
                        <span class="val before" class:spec={special(c.before)}>{c.before}</span>
                        <span class="arr"> → </span>
                        <span class="val after" class:spec={special(c.after)} class:nullv={c.after === "null"}>{c.after}</span>
                      {:else}
                        <span class="val" class:spec={special(c.value ?? "")}>{c.value}</span>
                      {/if}
                    {:else}
                      <span class="val" class:spec={special(c.value ?? "")}>{c.value}</span>
                    {/if}
                    {#if c.forces}<span class="fnote ui">forces replacement</span>{/if}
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
      <div class="sec-head ui">Changes to Outputs</div>
      <div class="outs">
        {#each plan.outputs as o (o.from)}
          <div class="out-row">
            <span class="op" class:add={o.op === "+"} class:del={o.op === "-"} class:chg={o.op === "~"}>{o.op || " "}</span>
            <span class="oname">{o.name}</span>
            <span class="oval">
              {#if o.before !== undefined && o.after !== undefined}
                <span class="before" class:spec={special(o.before)}>{o.before}</span>
                <span class="arr"> → </span>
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
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <div class="ot-row" onclick={() => copyOut(e, i)}>
            <div class="ot-name">{e.name}</div>
            <div class="ot-val" class:spec={e.sensitive} class:multi={e.multiline}>{e.value}</div>
            <div class="ot-act ui">{copied === i ? "Copied" : "Copy"}</div>
          </div>
        {/each}
      </div>
    {/if}
  {:else if data.kind === "outputs"}
    <div class="summary ui">
      <div class="counts"><span class="label">{plural(data.entries.length, "output")}</span></div>
      <div class="tools">{#if !filtering}<button onclick={() => (filtering = true)}>Filter</button>{/if}</div>
    </div>
    {#if shownOutputs.length}
      <div class="outs-table">
        <div class="ot-head ui"><span>Name</span><span>Value</span></div>
        {#each shownOutputs as { e, i }, idx (i)}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <div class="ot-row" data-i={idx} onclick={() => copyOut(e, i)}>
            <div class="ot-name">{e.name}</div>
            <div class="ot-val" class:spec={e.sensitive} class:multi={e.multiline}>{e.value}</div>
            <div class="ot-act ui">{copied === i ? "Copied" : "Copy"}</div>
          </div>
        {/each}
      </div>
    {:else}
      <div class="none"><b>No outputs match “{filter}”</b><div class="ui">{plural(data.entries.length, "output")} hidden.</div></div>
    {/if}
  {/if}
</div>

<style>
  .tf { position: relative; font-family: var(--mono); }
  .summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 0 10px; border-bottom: 1px solid var(--line); margin-bottom: 8px; user-select: none; -webkit-user-select: none; }
  .counts { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .label { color: var(--text); font-weight: 500; }
  .pill { padding: 2px 8px; border-radius: 4px; background: var(--l1); color: var(--sec); font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); }
  button.pill:hover { background: var(--l2); color: var(--text); }
  .pill.on { outline: 1px solid var(--accent); color: var(--text); }
  .pill.add { color: var(--ansi-2); }
  .pill.update { color: var(--warn); }
  .pill.destroy, .pill.replace { color: var(--muted); }
  .pill.hot { color: var(--err); font-weight: 600; }
  .clear { color: var(--muted); font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); }
  .clear:hover { color: var(--text); }
  .tools { display: flex; gap: 14px; flex: none; }
  .tools button { color: var(--muted); font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); }
  .tools button:hover { color: var(--text); }

  .diag { margin: 8px 0 12px; padding: 8px 12px; border-radius: 4px; background: var(--l1); border-left: 2px solid var(--warn); }
  .diag.error { border-left-color: var(--err); }
  .diag-head { font-weight: 600; margin-bottom: 4px; }
  .diag.error .diag-head { color: var(--err); }
  .diag.warning .diag-head { color: var(--warn); }
  .diag pre { margin: 0; white-space: pre-wrap; word-break: break-word; font: inherit; color: var(--body); }

  .list { display: flex; flex-direction: column; gap: 2px; }
  .res { border-radius: 4px; border-left: 2px solid transparent; }
  .res.destroy, .res.replace { border-left-color: var(--err); }
  .res.update { border-left-color: var(--warn); }
  .res.create { border-left-color: var(--ansi-2); }
  .head { width: 100%; display: flex; align-items: baseline; gap: 8px; padding: 4px 8px; border-radius: 4px; text-align: left; font: inherit; line-height: var(--row); }
  .head:hover { background: var(--l1); }
  .twist { width: 1.5ch; flex: none; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .tag { flex: none; font: 500 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); letter-spacing: 0; padding: 1px 6px; border-radius: 3px; background: var(--l1); color: var(--sec); min-width: 76px; text-align: center; user-select: none; -webkit-user-select: none; }
  .tag.destroy, .tag.replace { color: var(--err); }
  .tag.update { color: var(--warn); }
  .tag.create { color: var(--ansi-2); }
  .sym { font-family: var(--mono); }
  .addr { min-width: 0; overflow-wrap: anywhere; }
  .prefix { color: var(--sec); }
  .tail { color: var(--text); font-weight: 500; }
  .forces { flex: none; color: var(--err); font-family: var(--ui); letter-spacing: 0; }
  .forces code { color: var(--err); }
  .meta { margin-left: auto; flex: none; font-family: var(--ui); letter-spacing: 0; }

  .body { padding: 4px 8px 8px 26px; overflow-x: auto; }
  .cl { display: flex; align-items: baseline; white-space: pre-wrap; word-break: break-word; line-height: var(--row); }
  .cl.ctx { color: var(--muted); }
  .op { width: 3.5ch; flex: none; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .cl.add .op, .op.add { color: var(--ansi-2); }
  .cl.del .op, .op.del, .cl.rep .op { color: var(--err); }
  .cl.chg .op, .op.chg { color: var(--warn); }
  .k { color: var(--text); }
  .eq, .arr { color: var(--muted); }
  .val { color: var(--body); }
  .cl.add .val { color: var(--ansi-2); }
  .cl.del .val { color: var(--err); }
  .before { color: var(--sec); }
  .after { color: var(--text); }
  .nullv { color: var(--err); }
  .spec { color: var(--muted) !important; font-style: italic; }
  .fnote { margin-left: 10px; color: var(--err); font-family: var(--ui); letter-spacing: 0; user-select: none; -webkit-user-select: none; }

  .sec-head { margin: 14px 0 6px; padding-top: 8px; border-top: 1px solid var(--line); font-weight: 500; color: var(--text); user-select: none; -webkit-user-select: none; }
  .outs { display: flex; flex-direction: column; gap: 2px; }
  .out-row { display: flex; align-items: baseline; gap: 8px; padding: 2px 4px; line-height: var(--row); }
  .oname { color: var(--text); min-width: 160px; flex: none; }
  .oval { color: var(--body); white-space: pre-wrap; word-break: break-word; }

  .outs-table { display: flex; flex-direction: column; }
  .ot-head { display: grid; grid-template-columns: minmax(140px, 240px) 1fr auto; gap: 12px; padding: 2px 8px 6px; border-bottom: 1px solid var(--line); user-select: none; -webkit-user-select: none; }
  .ot-row { display: grid; grid-template-columns: minmax(140px, 240px) 1fr auto; gap: 12px; padding: 4px 8px; border-radius: 4px; align-items: baseline; line-height: var(--row); }
  .ot-row:hover { background: var(--l1); }
  .ot-name { color: var(--text); font-weight: 500; overflow-wrap: anywhere; }
  .ot-val { color: var(--body); overflow-wrap: anywhere; }
  .ot-val.multi { white-space: pre-wrap; }
  .ot-act { opacity: 0; user-select: none; -webkit-user-select: none; }
  .ot-row:hover .ot-act { opacity: 1; }

  .none { padding: 8px 0; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); letter-spacing: 0; }
  .none b { font-weight: 500; color: var(--text); }
</style>
