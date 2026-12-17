<script lang="ts">
  // One thing Claude Code did, in a line. Opened, it shows what came of it: an edit as a diff, output in the same
  // views a command of your own gets.
  import { copyText } from "../control";
  import { duration, elapsed } from "../format";
  import type { Rec } from "../session/recorder";
  import type { Frame } from "../views/Rows.svelte";
  import { markdown } from "../views/markdown";
  import MarkdownView from "../views/MarkdownView.svelte";
  import { guess, show, type Shown } from "../views/show.svelte";
  import Diff from "./Diff.svelte";
  import { diff, helper, output, tell, type Tool } from "./talk";
  let { tool: t, cwd, frame, now, look }: { tool: Tool; cwd: string; frame: Frame; now: number; look?: { tool: number } } = $props();

  let open = $state(false), plain = $state(false), viewed = $state(false);
  $effect(() => { if (look?.tool === t.key) open = plain = true; }); // find has a match in it
  const w = $derived(tell(t, cwd)), lines = $derived(open && !t.error ? diff(t) : []);
  // eslint-disable-next-line no-control-regex
  const text = $derived(open && !lines.length ? output(t).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "") : "");
  const plan = $derived(t.name === "ExitPlanMode" ? String(t.input.plan ?? "") : helper(t.name) ? text : ""), doc = $derived(open && plan ? markdown(plan.split("\n")) : undefined);
  const todos = $derived(t.name === "TodoWrite" ? (t.input.todos as { content: string; status: string }[]) ?? [] : []);
  const more = $derived([w.more, t.state === "running" ? (now - t.at >= 2000 ? elapsed(now - t.at) : "") : t.state === "asked" ? "waiting for you" : t.state === "denied" ? "you said no" : t.state === "stopped" ? `stopped after ${elapsed(t.ms)}` : t.state === "failed" ? "failed" : t.ms >= 1000 ? duration(t.ms) : ""].filter(Boolean).join(" · "));
  const command = $derived(t.name === "Bash" && /\n/.test(String(t.input.command ?? "").trim()) ? String(t.input.command) : "");

  /** The output as a table, a log or JSON, if it is one. */
  function view(el: HTMLElement) {
    if (t.name !== "Bash") return;
    const r = { command: String(t.input.command ?? ""), kind: "command", lines: text.split("\n").length, dropped: 0, pieces: [{ text, runs: [], lines: 0 }] } as unknown as Rec, g = guess(r);
    if (!g?.sure) return;
    let s: Shown | undefined, gone = false;
    show(r, g.kind, frame, () => {}, (got) => { if (gone || !got) return got?.remove(); s = got; el.append(s.el); viewed = true; }, () => gone);
    return () => { gone = true; s?.remove(); viewed = false; };
  }
</script>

<button class="line" data-tools={t.key} aria-expanded={open} onclick={() => (open = !open)}>
  <i class:up={open} class:busy={t.state === "running"}>▸</i><span class="say"><span class="did">{w.did}</span> {w.what}</span>{#if more}<span class="more" class:bad={t.state === "failed"}>· {more}</span>{/if}
</button>
{#if open}
  <div class="what" data-in={t.key}>
    {#if command}<pre class="cmd">{command}</pre>{/if}
    {#if lines.length}<Diff {lines} />
    {:else if todos.length}<ul>{#each todos as d, i (i)}<li class:done={d.status === "completed"}>{d.status === "completed" ? "☑" : d.status === "in_progress" ? "▸" : "☐"} {d.content}</li>{/each}</ul>
    {:else if doc}<MarkdownView {doc} source={plan.split("\n")} {frame} leave={() => {}} />
    {:else if text}
      {#if !plain}<div {@attach view}></div>{/if}
      {#if !viewed}<pre class:bad={!!t.error}>{text}</pre>{/if}
      <div class="acts2"><button onclick={() => copyText(text)}>Copy output</button>{#if viewed || plain}<button onclick={() => (plain = !plain)}>{plain ? "Show as a view" : "Original"}</button>{/if}</div>
    {:else}<div class="none">{t.state === "running" || t.state === "asked" ? "Nothing yet" : t.name === "Read" ? "The file was read. Its text isn't kept here" : "No output"}</div>{/if}
  </div>
{/if}

<style>
  .line { display: flex; gap: 8px; max-width: 100%; color: var(--muted); font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); user-select: none; -webkit-user-select: none; }
  .line:hover { color: var(--text); }
  i { width: 12px; flex: none; font-style: normal; transition: rotate 0.15s; } i.up { rotate: 90deg; }
  .busy { color: var(--accent); animation: busy 0.9s ease-in-out infinite alternate; } @keyframes busy { to { opacity: 0.35; } }
  .say { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .more { flex: none; }
  .bad { color: var(--err); }
  .what { margin: 8px 0 8px 20px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  pre { margin: 0; max-height: 420px; overflow: auto; background: var(--l1); border-radius: 6px; padding: 10px 14px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--body); white-space: pre-wrap; overflow-wrap: anywhere; }
  pre.bad { color: var(--err); } .cmd { color: var(--text); margin: 0; }
  ul { margin: 0; padding: 0; list-style: none; color: var(--body); } .done { color: var(--muted); }
  .acts2 { display: flex; gap: 20px; font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); color: var(--muted); user-select: none; -webkit-user-select: none; } .acts2 button:hover { color: var(--text); }
  .none { font-size: calc(12px * var(--k)); color: var(--muted); }
</style>
