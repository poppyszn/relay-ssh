<script lang="ts">
  // What Claude Code waits for: a permission, a plan to approve, or an answer. The keys are those of its own
  // screen. Nothing is chosen by a key that was already on its way when the question came.
  import { untrack } from "svelte";
  import { app } from "../app.svelte";
  import Effect from "../assist/Effect.svelte";
  import { rise } from "../motion";
  import type { Session } from "../session/session.svelte";
  import type { Frame } from "../views/Rows.svelte";
  import { markdown } from "../views/markdown";
  import MarkdownView from "../views/MarkdownView.svelte";
  import { agents } from "./agents";
  import Diff from "./Diff.svelte";
  import { choices, diff, refuse, replies, tell, type Ask, type Option, type Question } from "./talk";
  let { session: s, ask: a, active, frame, left, words }: { session: Session; ask: Ask; active: boolean; frame: Frame; left: number; words: (w: { hint: string; done: (text: string) => void } | undefined) => void } = $props();

  let born = performance.now();
  const cwd = untrack(() => s.talk?.cwd ?? "");
  const questions = untrack(() => (a.name === "AskUserQuestion" ? ((a.input.questions ?? []) as Question[]) : []));
  let n = $state(0), at = $state(0), picked: Set<number> = $state.raw(new Set()), answers: Record<string, string> = {};
  const q = $derived(questions[n]), plan = untrack(() => (a.name === "ExitPlanMode" ? markdown(String(a.input.plan ?? "").split("\n")) : undefined));
  const options: Option[] = $derived(q ? [...q.options.map((o) => ({ label: o.label, note: o.description })), { label: "Type a different answer", type: "answer" as const }] : choices(a, cwd));
  const does = untrack(() => tell({ name: a.name, input: a.input, state: "asked", steps: 0 }, cwd)), change = untrack(() => diff({ name: a.name, input: a.input }));
  const rest = untrack(() => (a.name === "Bash" || change.length || plan || a.name === "Step" || questions.length || !Object.keys(a.input).length ? "" : JSON.stringify(a.input, null, 2)));
  const who = untrack(() => (a.sub ? "A helper of Claude Code" : agents[s.talk?.agent ?? "claude"].name));
  const title = $derived(q ? `${who} has a question${questions.length > 1 ? ` · ${n + 1} of ${questions.length}` : ""}` : plan ? `${who} has a plan` : a.name === "Step" ? `${who} asks first: ${does.what}` : `${who} wants to ${does.did.toLowerCase()}${a.name === "Bash" ? " a command" : ` ${does.what}`}`);

  function answer(text: string) {
    answers[q.question] = text;
    words(undefined);
    if (n + 1 < questions.length) { n++; at = 0; picked = new Set(); return; }
    s.decide(a.id, replies(a, answers));
  }
  function choose(i: number) {
    const o = options[i];
    at = i;
    if (o.type === "answer") return words({ hint: "Type your answer", done: answer });
    if (o.type === "reason") return words({ hint: plan ? "Say what to change in the plan" : "Say what to do instead, or press ↵ to just say no", done: (text) => { words(undefined); s.decide(a.id, refuse(text)); } });
    if (!q) return s.decide(a.id, o.decision);
    if (!q.multiSelect) return answer(o.label);
    const p = new Set(picked);
    if (!p.delete(i)) p.add(i);
    picked = p;
  }
  const several = () => answer([...picked].sort((x, y) => x - y).map((i) => options[i].label).join(", "));

  function keys(e: KeyboardEvent) {
    if (!active || app.covered || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest?.("textarea, input, .side")) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], digit = /^[1-9]$/.test(e.key) ? +e.key - 1 : -1;
    if (!step && digit < 0 && !/^(Enter|Escape| )$/.test(e.key)) { if (e.key.length === 1) born = performance.now(); return; } // someone writing a message, whose Return isn't an answer
    if (e.key === "Enter" && (e.target as Element).closest("button:not([role=option])")) return;
    e.preventDefault(); e.stopPropagation();
    if (step) { at = (at + step + options.length) % options.length; return; }
    if (e.repeat || performance.now() - born < 600) return;
    if (e.key === "Escape") s.escape();
    else if (digit >= 0) { if (digit < options.length) choose(digit); }
    else if (e.key === "Enter" && q?.multiSelect && picked.size && !options[at].type) several();
    else if (e.key === "Enter" || q?.multiSelect) choose(at);
  }
</script>

<svelte:window onkeydowncapture={keys} />

<div {@attach rise} class="ask" role="dialog" aria-label={title}>
  <div class="title">{title}{#if left}<span> · {left} more after this</span>{/if}</div>
  {#if q}<p>{q.question}</p>{/if}
  {#if a.name === "Bash"}<Effect session={s} command={String(a.input.command ?? "")} folder={cwd} production={!!s.conn?.production} /><pre>{a.input.command}</pre>{#if a.input.description}<p class="ui">{a.input.description}</p>{/if}{/if}
  {#if change.length}<div class="tall"><Diff lines={change} /></div>{/if}
  {#if plan}<MarkdownView doc={plan} source={String(a.input.plan).split("\n")} {frame} leave={() => {}} />{/if}
  {#if rest}<pre>{rest}</pre>{/if}
  <div role="listbox" tabindex="-1" aria-label={title} {@attach (el) => el.focus({ preventScroll: true })}>
    {#each options as o, i (i)}
      <button role="option" aria-selected={i === at} tabindex="-1" onpointermove={() => (at = i)} onclick={() => choose(i)}>
        <span class="n">{q?.multiSelect && !o.type ? (picked.has(i) ? "☑" : "☐") : i + 1}</span><span>{o.label}{#if o.note}<small>{o.note}</small>{/if}</span>
      </button>
    {/each}
  </div>
  <div class="ui">↑↓ or a number to choose · {q?.multiSelect ? "space to pick · ↵ to answer" : "↵ to answer"} · Esc to {q ? "skip the question" : "say no and stop"}</div>
</div>

<style>
  .ask { display: flex; flex-direction: column; gap: 8px; font: 400 calc(14px * var(--k)) / calc(22px * var(--k)) var(--ui); letter-spacing: 0; color: var(--body); }
  .title { font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); color: var(--text); overflow-wrap: anywhere; } .title span { color: var(--muted); }
  p { margin: 0; max-width: calc(760px * var(--k)); overflow-wrap: anywhere; }
  pre { margin: 0; max-height: 40vh; overflow: auto; background: var(--l1); border-radius: 6px; padding: 10px 14px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  .tall { max-height: 45vh; overflow: auto; border-radius: 6px; }
  [role="listbox"] { outline: none; margin: 4px 0; user-select: none; -webkit-user-select: none; }
  [role="option"] { position: relative; display: flex; width: 100%; max-width: calc(760px * var(--k)); padding: 3px 0; color: var(--body); }
  [role="option"][aria-selected="true"] { color: var(--text); }
  [role="option"][aria-selected="true"]::before { content: "›"; position: absolute; left: -20px; color: var(--accent); font-weight: 500; }
  .n { width: 24px; flex: none; color: var(--muted); }
  small { margin-left: 8px; font-size: calc(12px * var(--k)); color: var(--muted); }
</style>
