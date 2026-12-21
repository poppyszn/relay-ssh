<script lang="ts">
  // Reusable summary bar: proportional meaning-colour meter with counts in words under it.
  // Supports optional striped ("hatch") segments for "replaced" items (e.g. PlanMap).
  import { count } from "../../format";

  export interface BarPart {
    label: string;
    count: number;
    tone: "ok" | "warn" | "err" | "skip" | "neutral";
    hatch?: boolean;
  }

  let { headline = "", tone = "neutral", parts = [], note = "" }: {
    headline?: string;
    tone?: "ok" | "warn" | "err" | "skip" | "neutral";
    parts?: BarPart[];
    note?: string;
  } = $props();

  const visible = $derived(parts.filter((p) => p.count > 0));
  const total = $derived(visible.reduce((n, p) => n + p.count, 0));
  const cls = (t: BarPart["tone"]) => (t === "ok" ? "ok" : t === "warn" ? "warn" : t === "err" ? "err" : "skip");
</script>

<div class="sum ui">
  {#if headline || note}
    <div class="top">
      {#if headline}<span class="head {tone}">{headline}</span>{/if}
      {#if note}<span class="note">{note}</span>{/if}
    </div>
  {/if}
  {#if total > 0}
    <div class="meter" role="img" aria-label={visible.map((p) => `${p.count} ${p.label}`).join(", ")}>
      {#each visible as p (p.label)}<span class={cls(p.tone)} class:hatch={p.hatch} style:flex-grow={p.count}></span>{/each}
    </div>
    <div class="legend">
      {#each visible as p (p.label)}<span class={cls(p.tone)}><b>{count(p.count)}</b> {p.label}</span>{/each}
    </div>
  {/if}
</div>

<style>
  .sum { margin: 0 0 14px; font-family: var(--ui); }
  .top { display: flex; align-items: baseline; gap: 12px; margin-bottom: 6px; }
  .head { font: 500 calc(13px * var(--k)) / calc(18px * var(--k)) var(--ui); color: var(--text); }
  .head.ok { color: var(--ansi-2); }
  .head.warn { color: var(--warn); }
  .head.err { color: var(--err); }
  .note { color: var(--muted); }
  .meter { display: flex; gap: 2px; height: 6px; border-radius: 3px; overflow: hidden; margin-bottom: 6px; max-width: 420px; }
  .meter span { min-width: 4px; }
  .meter .ok { background: var(--ansi-2); }
  .meter .warn { background: var(--warn); }
  .meter .err { background: var(--err); }
  .meter .skip { background: var(--muted); }
  .meter .hatch { background: repeating-linear-gradient(-45deg, var(--err) 0 4px, color-mix(in srgb, var(--err) 35%, var(--bg)) 4px 8px); }
  .legend { display: flex; flex-wrap: wrap; gap: 16px; color: var(--sec); }
  .legend b { font-weight: 500; }
  .legend .ok { color: var(--ansi-2); }
  .legend .warn { color: var(--warn); }
  .legend .err { color: var(--err); }
  .legend .skip { color: var(--muted); }
</style>
