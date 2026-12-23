<script lang="ts">
  // Reusable timeline of steps for builds, installs, migrations and multi-step commands.
  import { plural } from "../../format";
  import Part from "./Part.svelte";
  import SpanLine from "./SpanLine.svelte";
  import type { LineTone, Token } from "../read/tokens";

  export interface StepItem {
    id: string;
    line: number;
    label: string;
    tone: LineTone;
    duration?: string;
    tokens?: Token[];
    changed?: boolean;
    details?: { line: number; text: string; tokens?: Token[] }[];
  }

  let { steps, rowIndex }: { steps: StepItem[]; rowIndex?: (line: number) => number } = $props();
  let open: Set<string> = $state.raw(new Set());
  const flip = (id: string) => { const s = new Set(open); if (!s.delete(id)) s.add(id); open = s; };
  const mark = (t: LineTone) => (t === "ok" ? "✓" : t === "err" ? "✗" : t === "warn" ? "!" : t === "skip" ? "·" : "▸");
</script>

<ol class="timeline">
  <Part items={steps}>{#snippet item(s)}
    {@const hasMore = !!s.details?.length}
    {@const isOpen = open.has(s.id) || s.tone === "err"}
    <li class="step {s.tone}" data-i={rowIndex?.(s.line)}>
      <span class="dot {s.tone}" aria-hidden="true">{mark(s.tone)}</span>
      <div class="content">
        {#if hasMore}
          <button class="shead" aria-expanded={isOpen} onclick={() => flip(s.id)}>
            <span class="slabel"><SpanLine text={s.label} tokens={s.tokens} changed={s.changed} /></span>
            {#if s.duration}<span class="sdur ui">{s.duration}</span>{/if}
            {#if !isOpen}<span class="smeta ui">{plural(s.details!.length, "line")}</span>{/if}
          </button>
          {#if isOpen}
            <div class="details">
              <Part items={s.details!}>
                {#snippet item(d)}<div class="dline" data-i={rowIndex?.(d.line)}><SpanLine text={d.text} tokens={d.tokens} /></div>{/snippet}
              </Part>
            </div>
          {/if}
        {:else}
          <div class="shead plain">
            <span class="slabel"><SpanLine text={s.label} tokens={s.tokens} changed={s.changed} /></span>
            {#if s.duration}<span class="sdur ui">{s.duration}</span>{/if}
          </div>
        {/if}
      </div>
    </li>
  {/snippet}</Part>
</ol>

<style>
  .timeline { list-style: none; margin: 6px 0 10px; padding: 0; }
  .step { position: relative; display: flex; gap: 10px; padding: 2px 0 4px; }
  .step:not(:last-child)::before { content: ""; position: absolute; left: 5px; top: 18px; bottom: -2px; width: 1px; background: var(--line); }
  .dot { flex: none; width: 12px; text-align: center; color: var(--muted); font-family: var(--mono); }
  .dot.ok { color: var(--ansi-2); }
  .dot.err { color: var(--err); }
  .dot.warn { color: var(--warn); }
  .content { flex: 1; min-width: 0; }
  .shead { display: flex; align-items: baseline; gap: 10px; width: 100%; text-align: left; font: inherit; color: var(--body); }
  button.shead { cursor: pointer; border-radius: 3px; }
  button.shead:hover { background: var(--l1); }
  .slabel { flex: 1; min-width: 0; }
  .sdur, .smeta { flex: none; color: var(--muted); }
  .details { padding: 2px 0 4px 12px; color: var(--sec); }
  .dline { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
