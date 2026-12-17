<script lang="ts">
  import { count, plural } from "../format";
  import Bar from "./Bar.svelte";
  import type { LiveLog } from "./live.svelte";
  import type { Log } from "./log";
  import Rows, { type Frame } from "./Rows.svelte";
  import type { Source } from "./source";
  let { log: whole, source: text, live, filter: first = "", frame, leave }: { log?: Log; source?: Source; live?: LiveLog; filter?: string; frame: Frame; leave: () => void } = $props();

  // While the command runs, both grow in place; the version says when.
  const log = $derived((live?.version, live?.log ?? whole!)), source = $derived((live?.version, live?.source ?? text!));

  // svelte-ignore state_referenced_locally
  let filtering = $state(!!first), filter = $state(first);
  $effect(() => { if (live) live.filter = filter; });
  let open: Set<number> = $state.raw(new Set()), shut: Set<number> = $state.raw(new Set()); // repeats opened, traces closed
  const shown = $derived((live?.version, log.shown(source.lines, filter, open)));
  // Widths in characters, the same for every entry.
  const clock = $derived((live?.version, log.entries.reduce((w, e) => Math.max(w, log.clock(e).length), 0)));
  const word = $derived((live?.version, log.levels ? log.entries.reduce((w, e) => Math.max(w, e.word.length), 0) : 0));
  const from = $derived((live?.version, log.sources.size > 1 ? Math.max(...[...log.sources].map((s) => s.length)) : 0));
  const room = $derived(Math.max(20, frame.cols - 2 - (from ? from + 2 : 0) - (clock ? clock + 2 : 0) - (word ? word + 2 : 0)));
  const said = (at: number) => { const e = log.entries[at]; return e.message ?? source.lines[e.line].slice(e.from); };
  // The other fields of a JSON entry get what is left of the line, and all they need once opened.
  let wide: Set<number> = $state.raw(new Set());
  const fields = (at: number, times: number) => {
    const e = log.entries[at], all = e.fields ?? "", left = room - said(at).length % room - 2 - (times > 1 ? 24 : 0);
    return wide.has(at) || all.length <= left ? { text: all, cut: false } : { text: left > 12 ? all.slice(0, left - 2) : "", cut: true };
  };
  const wrap = (length: number, width: number) => Math.max(1, Math.ceil(length / width));
  const height = (i: number) => {
    const { at, times, more } = shown[i], e = log.entries[at];
    const f = e.fields ? fields(at, times) : undefined;
    let n = wrap(said(at).length + (f ? 2 + f.text.length + (f.cut ? 1 : wide.has(at) ? 3 : 0) : 0) + (times > 1 ? 24 : 0), room);
    if (more && !shut.has(at)) for (let l = e.line + 1; l <= e.line + more; l++) n += wrap(source.lines[l].length, frame.cols - 2);
    return n;
  };
  const flip = (s: Set<number>, at: number) => { const n = new Set(s); if (!n.delete(at)) n.add(at); return n; };

  export function search() { filtering = true; }
  export const lines = (from: number, to: number) => shown.slice(from, to + 1).flatMap(({ at, until }) => { const a = log.entries[at], b = log.entries[until]; return source.lines.slice(a.line, b.line + b.more + 1); }).join("\n");
  export const size = () => shown.length;
  const wpx = (n: number) => `${(n * frame.cw).toFixed(2)}px`;
</script>

<div class="log" style:--time={wpx(clock + 2)} style:--word={wpx(word + 2)} style:--from={wpx(from + 2)}>
  {#if filtering}
    <Bar bind:value={filter} label="filter, such as level:warn,error timeout" close={() => { filtering = false; filter = ""; leave(); }}>
      <span>{count(shown.reduce((n, s) => n + s.times, 0))} of {plural((live?.version, log.entries.length), "entry", "entries")}</span>
    </Bar>
  {/if}
  <Rows n={shown.length} unit={frame.ch} lines={height} {frame}>
    {#snippet row(i)}
      {@const s = shown[i]}{@const e = log.entries[s.at]}{@const f = e.fields ? fields(s.at, s.times) : undefined}
      <div class="entry {e.level}" data-i={i}>
        {#if clock}<span class="time" title={e.time}>{log.clock(e)}</span>{/if}
        {#if from}<span class="from">{e.source ?? ""}</span>{/if}
        {#if word}<span class="word">{e.word}</span>{/if}
        <span class="said">{#if e.message !== undefined}{e.message}{#if f}<span class="fields">{e.message ? "  " : ""}{f.text}{#if f.cut}<button title="Show every field" aria-label="Show every field" onclick={() => (wide = flip(wide, s.at))}>…</button>{:else if wide.has(s.at)}<button aria-label="Show less" onclick={() => (wide = flip(wide, s.at))}> ▴</button>{/if}</span>{/if}{:else}{#each source.segs(e.line, e.from) as g}{#if g.css}<span style={g.css}>{g.text}</span>{:else}{g.text}{/if}{/each}{/if}{#if s.times > 1}<button class="fold" title="Show each one" onclick={() => (open = flip(open, s.at))}>×{count(s.times)} ▸{#if log.entries[s.until].time}{" "}until {log.clock(log.entries[s.until])}{/if}</button>{:else if open.has(s.at)}<button class="fold" onclick={() => (open = flip(open, s.at))}>▾ fold</button>{/if}</span>
        {#if s.more}<button class="twist" aria-expanded={!shut.has(s.at)} aria-label="{plural(s.more, "more line")}" onclick={() => (shut = flip(shut, s.at))}>{shut.has(s.at) ? "▸" : "▾"}</button>{/if}
      </div>
      {#if s.more && !shut.has(s.at)}<div class="more" data-i={i}>{#each { length: s.more } as _, k}<div>{#each source.segs(e.line + 1 + k) as g}{#if g.css}<span style={g.css}>{g.text}</span>{:else}{g.text}{/if}{/each}</div>{/each}</div>{/if}
    {/snippet}
  </Rows>
  {#if live?.tail}<div class="tail">{live.tail}</div>{/if}
  {#if filter && !shown.length}<div class="none ui">No entries match “{filter}”. {plural(log.entries.length, "entry is", "entries are")} hidden, not removed.</div>{/if}
</div>

<style>
  .entry { display: flex; position: relative; line-height: var(--row); min-height: var(--row); }
  .time { flex: none; width: var(--time); color: var(--muted); white-space: pre; }
  .word { flex: none; width: var(--word); color: var(--muted); }
  .from { flex: none; width: var(--from); color: var(--muted); white-space: pre; }
  .fields { color: var(--muted); } .fields button { color: var(--text); padding: 0 1px; user-select: none; -webkit-user-select: none; }
  .said { flex: 1; min-width: 0; white-space: break-spaces; word-break: break-all; }
  .warn .word { color: var(--warn); }
  .error .word { color: var(--err); }
  .error .said { color: var(--text); }
  .debug .said, .trace .said { color: var(--sec); }
  .more { color: var(--sec); padding-left: 2ch; }
  .more > div { white-space: break-spaces; word-break: break-all; min-height: var(--row); line-height: var(--row); }
  .twist { position: absolute; left: -16px; width: 16px; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .fold { margin-left: 2ch; color: var(--muted); user-select: none; -webkit-user-select: none; }
  .fold:hover, .twist:hover { color: var(--text); }
  .tail { white-space: break-spaces; word-break: break-all; min-height: var(--row); line-height: var(--row); color: var(--text); }
  .none { padding: 8px 0; }
</style>
