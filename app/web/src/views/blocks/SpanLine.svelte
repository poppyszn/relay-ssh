<script lang="ts">
  // Renders one line with semantic highlights for universal tokens while preserving exact original text.
  import type { Token, TokenKind } from "../read/tokens";

  let { text, tokens = [], changed = false }: { text: string; tokens?: Token[]; changed?: boolean } = $props();

  const pieces = $derived.by(() => {
    if (!tokens.length) return [{ text, kind: "" as "" | TokenKind }];
    const out: { text: string; kind: "" | TokenKind }[] = [];
    let at = 0;
    for (const t of tokens) {
      if (t.start > at) out.push({ text: text.slice(at, t.start), kind: "" });
      out.push({ text: text.slice(t.start, t.end), kind: t.kind });
      at = t.end;
    }
    if (at < text.length) out.push({ text: text.slice(at), kind: "" });
    return out;
  });
</script>

<span class="sline" class:changed>{#each pieces as p, i (i)}{#if p.kind}<span class="tok {p.kind}">{p.text}</span>{:else}{p.text}{/if}{/each}</span>

<style>
  .sline { white-space: pre-wrap; overflow-wrap: anywhere; }
  .sline.changed { background: var(--l1); border-radius: 3px; }
  .tok.ok { color: var(--ansi-2); font-weight: 500; }
  .tok.warn { color: var(--warn); font-weight: 500; }
  .tok.err { color: var(--err); font-weight: 500; }
  .tok.skip { color: var(--muted); }
  .tok.file { color: var(--text); text-decoration: underline; text-decoration-color: var(--line); text-underline-offset: 2px; }
  .tok.url, .tok.addr { color: var(--accent); }
  .tok.duration, .tok.size, .tok.version { color: var(--sec); }
</style>
