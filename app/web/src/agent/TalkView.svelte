<script lang="ts">
  // The conversation itself, while it goes on and once it has ended.
  import { untrack } from "svelte";
  import { agents } from "./agents";
  import Mark from "./Mark.svelte";
  import { count } from "../format";
  import { rise } from "../motion";
  import type { Frame } from "../views/Rows.svelte";
  import { markdown } from "../views/markdown";
  import MarkdownView from "../views/MarkdownView.svelte";
  import { rows, tellReads, type Reply, type Talk } from "./talk";
  import ToolLine from "./ToolLine.svelte";
  let { talk, frame, now = 0, live = false, look, original }: { talk: Talk; frame: Frame; now?: number; live?: boolean; look?: { tool: number } /* opened by find */; original?: () => void } = $props();

  const who = $derived(agents[talk.agent].name);
  const all = $derived(rows(talk.items));
  const STEP = 60; // a long one is drawn from its end, and grows upwards between frames
  let drawn = $state(STEP);
  $effect(() => { if (drawn < all.length) { const t = setTimeout(() => (drawn += STEP)); return () => clearTimeout(t); } });
  $effect(() => { void all; if (!live) frame.resized(); });
  const at = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const read = (r: Reply) => markdown(r.text.split("\n"), true);
  const come = (el: HTMLElement) => { if (live && drawn >= all.length) rise(el); };
  let opened: Set<number> = $state.raw(new Set());
  const flip = (k: number) => { const s = new Set(opened); if (!s.delete(k)) s.add(k); opened = s; };
  $effect(() => { const r = look && all.find((r) => "reads" in r && r.reads.some((t) => t.key === look.tool)); if (r) untrack(() => { if (!opened.has(r.key)) flip(r.key); }); });

  export function search() {}
  export const lines = () => "";
  export const size = () => 0;
</script>

<div class="talk">
  {#if all.length > drawn}<div class="ui">{count(all.length - drawn)} earlier</div>{/if}
  {#each all.slice(-drawn) as r, i (r.key)}
    {#if "reads" in r}
      <div class="tools" {@attach come}>
        {#if r.reads.length === 1}<ToolLine tool={r.reads[0]} cwd={talk.cwd} {frame} {now} {look} />
        {:else}
          <button class="line" data-tools={r.reads.map((t) => t.key).join(" ")} aria-expanded={opened.has(r.key)} onclick={() => flip(r.key)}><i class:up={opened.has(r.key)}>▸</i><span>{tellReads(r.reads, talk.cwd)}</span></button>
          {#if opened.has(r.key)}<div class="in">{#each r.reads as t (t.key)}<ToolLine tool={t} cwd={talk.cwd} {frame} {now} {look} />{/each}</div>{/if}
        {/if}
      </div>
    {:else if r.item.kind === "you"}
      <section {@attach come}><div class="ui">You · {at(r.item.at)}{#if r.item.sent && live && talk.state === "working"}<span> · waits until {who} can read it</span>{/if}</div><div class="said">{r.item.text}</div></section>
    {:else if r.item.kind === "reply"}
      {@const doc = read(r.item)}{@const before = all[all.length - Math.min(drawn, all.length) + i - 1]}
      <section {@attach come}>
        {#if !(before && "item" in before && before.item.kind === "reply")}<div class="ui"><Mark of={talk.agent} />{who}</div>{/if}
        {#if doc}<MarkdownView {doc} source={r.item.text.split("\n")} {frame} leave={() => {}} />{:else}<div class="plain">{r.item.text}</div>{/if}
      </section>
    {:else if r.item.kind === "tool"}
      <div class="tools" {@attach come}><ToolLine tool={r.item} cwd={talk.cwd} {frame} {now} {look} /></div>
    {:else}
      <div class="note" class:bad={r.item.tone === "bad"} {@attach come}>
        <b>{r.item.title}</b>{#if r.item.text}<span>{r.item.tone === "bad" ? "" : "· "}{r.item.text}</span>{/if}
        {#if r.item.tone === "bad" && original && (talk.agent === "claude" || r.item.own)}<button class="b" onclick={original}>{talk.agent === "claude" ? `Show ${who}'s screen` : `Use ${who}'s own screen`}</button>{/if}
      </div>
    {/if}
  {/each}
</div>

<style>
  .talk { display: flex; flex-direction: column; gap: calc(20px * var(--k)); letter-spacing: 0; font: 400 calc(14px * var(--k)) / calc(22px * var(--k)) var(--ui); }
  section { min-width: 0; }
  .ui { user-select: none; -webkit-user-select: none; margin-bottom: 4px; }
  .said { font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; max-width: calc(960px * var(--k)); }
  .plain { white-space: pre-wrap; overflow-wrap: anywhere; }
  .tools + .tools { margin-top: calc(-14px * var(--k)); }
  .in { padding-left: 20px; margin-top: 4px; display: flex; flex-direction: column; gap: 4px; }
  .line { display: flex; gap: 8px; max-width: 100%; color: var(--muted); font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); user-select: none; -webkit-user-select: none; }
  .line:hover { color: var(--text); }
  .line i { width: 12px; flex: none; font-style: normal; transition: rotate 0.15s; } .line i.up { rotate: 90deg; }
  .line span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .note { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); color: var(--muted); }
  .note b { font-weight: 400; color: var(--text); }
  .bad { flex-direction: column; align-items: flex-start; gap: 8px; font-size: calc(13px * var(--k)); line-height: calc(20px * var(--k)); color: var(--body); }
  .bad b { color: var(--err); } .bad span { overflow-wrap: anywhere; }
</style>
