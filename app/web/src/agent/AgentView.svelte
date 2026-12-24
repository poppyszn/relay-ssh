<script lang="ts">
  // An agent as a conversation. Claude Code runs in the terminal underneath, and what is typed here is typed
  // there. One without a screen gets it as a message.
  import { onMount } from "svelte";
  import { app } from "../app.svelte";
  import { plural } from "../format";
  import { fade, fromBottom } from "../motion";
  import type { Session } from "../session/session.svelte";
  import { keysOf } from "../shortcuts.svelte";
  import type { Frame } from "../views/Rows.svelte";
  import { agents } from "./agents";
  import { heading } from "./acp";
  import { TalkFind } from "./find.svelte";
  import AskCard from "./AskCard.svelte";
  import { modelName, modeName, type Tool, type You } from "./talk";
  import TalkView from "./TalkView.svelte";
  import Thinking from "./Thinking.svelte";
  let { session: s, active, top }: { session: Session; active: boolean; top: number } = $props();

  let page: HTMLElement, inner: HTMLElement, field: HTMLTextAreaElement;
  let frame: Frame | undefined = $state.raw(), following = true, away = $state(false);
  let text = $state(""), draft = "", back = 0, words: { hint: string; done: (text: string) => void } | undefined = $state.raw();
  const t = $derived(s.talk!), ask = $derived(t.asks[0]), closed = $derived(!!ask && !words || t.state === "ended");
  const who = $derived(agents[t.agent].name), bare = $derived(t.agent !== "claude");
  const said = $derived(t.items.filter((i): i is You => i.kind === "you").map((i) => i.text));

  // Between one thing that can be read and the next. Text that has stopped growing counts after a moment.
  let quiet = $state(false), look: { tool: number } | undefined = $state.raw();
  $effect(() => {
    const last = t.items.at(-1), busy = t.state === "working" && !ask && !t.elsewhere && !(last?.kind === "tool" && last.state === "running");
    if (!busy) { quiet = false; return; }
    if (last?.kind === "reply") quiet = false;
    const wait = setTimeout(() => (quiet = true), last?.kind === "reply" ? 1200 : 150);
    return () => clearTimeout(wait);
  });

  const end = () => { if (following && page) page.scrollTop = page.scrollHeight; };
  onMount(() => {
    frame = s.frameIn(page, end);
    const seen = new ResizeObserver(end);
    seen.observe(inner); seen.observe(page);
    s.toField = () => { if (closed) page.querySelector<HTMLElement>("[role=listbox]")?.focus({ preventScroll: true }); else field.focus(); };
    const find = (s.finder = new TalkFind(inner, page, () => t.items.filter((i): i is Tool => i.kind === "tool"), (tool) => (look = { tool }), () => (following = false)));
    let tries = 0;
    s.toTool = (key) => { const el = inner.querySelector(`[data-tools~="${key}"]`); if (el) { tries = 0; following = false; el.scrollIntoView({ block: "center" }); } else if (tries++ < 60) requestAnimationFrame(() => s.toTool?.(key)); };
    if (active && !app.covered) s.focus();
    return () => { s.toTool = undefined; seen.disconnect(); find.end(); if (s.finder === find) s.finder = undefined; s.toField = undefined; };
  });
  // A question takes the field; what was being written comes back after it.
  let asking = "";
  $effect(() => { const id = ask?.id ?? ""; if (id === asking) return; if (!asking) draft = text; asking = id; words = undefined; text = id ? "" : draft; if (!id && active && !app.covered) queueMicrotask(() => s.focus()); });
  $effect(() => { if (!closed && active && document.activeElement === document.body && !app.covered) field.focus(); }); // a field that was closed has lost it
  const say = (w: typeof words) => { words = w; text = ""; if (w) queueMicrotask(() => field.focus()); };
  $effect(() => { void text; if (!field) return; field.style.height = "0"; field.style.height = `${field.scrollHeight}px`; });

  function send() {
    const m = text.trimEnd();
    if (words) { if (m || !/answer/.test(words.hint)) words.done(m); return; }
    if (!m.trim()) return;
    text = ""; back = 0; following = true;
    void s.message(m).then((ok) => { if (ok) return; if (ask) draft = m; else text = m + text; });
  }
  function keys(e: KeyboardEvent) {
    if (e.isComposing) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) { stop(); send(); }
    else if (e.key === "Tab" && e.shiftKey && t.elsewhere) stop();
    else if (e.key === "Tab" && e.shiftKey) { stop(); void s.nextMode(); }
    else if (e.key === "Escape") { stop(); if (words) { say(undefined); queueMicrotask(() => s.focus()); } else if (t.state === "working") s.escape(); }
    else if (e.ctrlKey && e.key === "c") { stop(); if (text) text = ""; else if (bare && t.state === "working") s.escape(); else if (bare) s.leaveAgent(); else s.send("\x03"); }
    else if (e.ctrlKey && e.key === "d" && !text) { stop(); if (bare) s.leaveAgent(); else s.send("\x04"); }
    else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !words && !/\n/.test(text) && (!text || back)) {
      const n = Math.min(said.length, Math.max(0, back + (e.key === "ArrowUp" ? 1 : -1)));
      stop(); back = n; text = n ? said[said.length - n] : "";
    }
  }
  function scrolled() {
    if (!page) return; // it has just closed
    following = page.scrollHeight - page.clientHeight - page.scrollTop < 8;
    away = !following;
  }
  // A click puts the cursor back, unless something was being selected.
  const clicked = (e: PointerEvent) => { if (!(e.target as Element).closest("button, a, input, textarea") && getSelection()?.isCollapsed !== false) s.focus(); };
  /** Anything typed goes to the field, wherever the focus was left. */
  function anywhere(e: KeyboardEvent) {
    if (!active || app.covered || closed || e.metaKey || e.ctrlKey || e.key.length !== 1 || (e.target as Element).closest?.("textarea, input, .side, .views") || (e.key === " " && (e.target as Element).closest?.("button"))) return;
    field.focus();
  }
</script>

<svelte:window onkeydowncapture={anywhere} />

<div class="over" style:top="{top}px" {@attach fade}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="page" bind:this={page} onscroll={scrolled} onpointerup={clicked}>
    <div class="inner" bind:this={inner}>
      {#if !t.items.length}<p class="start">Type a task below. Your prompts and {who}'s replies appear here as you work. {bare ? `^D ends the conversation. ${who}'s own screen can't show it; to use that instead, see Settings → Assistant.` : `${keysOf("view")} shows ${who}'s own screen for the same session at any time.`}</p>{/if}
      {#if frame}
        <TalkView talk={t} {frame} now={s.now} live {look} original={() => (bare ? s.ownScreen() : s.showOwn(true))} />
        {#if ask}{#key ask.id}<AskCard session={s} {ask} {active} {frame} left={t.asks.length - 1} words={say} />{/key}
        {:else if t.elsewhere}<div class="else"><span>{t.elsewhere}</span><button class="b" onclick={() => s.showOwn(true)}>Answer on Claude Code's screen <kbd>{keysOf("view")}</kbd></button></div>
        {:else if quiet}<Thinking of={t.agent} about={heading(t.thought)} />{/if}
      {/if}
    </div>
  </div>
  {#if away}<button {@attach fromBottom} class="float down" onclick={() => { following = true; end(); s.focus(); }}>↓ Latest</button>{/if}
  <div class="foot">
    <textarea bind:this={field} bind:value={text} rows="1" spellcheck="false" aria-label={`Message ${who}`} disabled={closed} onkeydown={keys}
      oninput={() => (back = 0)}
      placeholder={t.state === "ended" ? `${who} is closing` : words ? words.hint : ask ? "Answer the question above to continue" : t.state === "working" ? `Add to what ${who} is doing` : `Message ${who}, or type / for a command`}></textarea>
    <div class="ui">
      <span>{ask || t.elsewhere ? "Waiting for you" : t.state === "working" ? "Working · Esc to interrupt" : t.state === "ended" ? "Ended" : "Ready"}{#if ask && t.asks.length > 1} · {plural(t.asks.length, "question")}{/if}</span>
      {#each (t.picks ?? []).filter((p) => p.kind !== "mode") as p, i (p.id)}<label class="pick" class:right={!i}>{p.name}: {p.all.find(([v]) => v === p.now)?.[1] ?? p.now}<select aria-label={p.name} value={p.now} onchange={(e) => { s.pickFor(p.id, e.currentTarget.value); s.focus(); }}>{#each p.all as [v, name] (v)}<option value={v}>{name}</option>{/each}</select></label>{/each}
      {#if t.model}<span class="right">Model: {modelName(t.model)}</span>{/if}
      <button class:right={!t.model && !t.picks?.length} title="Change mode" onclick={() => { void s.nextMode(); s.focus(); }}>{#if t.mode}Mode: {t.picks?.find((p) => p.kind === "mode")?.all.find(([v]) => v === t.mode)?.[1].toLowerCase() ?? modeName(t.mode)}{/if} <kbd>⇧Tab</kbd></button>
    </div>
  </div>
</div>

<style>
  .over { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--bg); z-index: 2; }
  .page { padding-top: 12px; padding-bottom: 24px; cursor: default; display: flex; flex-direction: column; }
  .inner { margin-top: auto; display: flex; flex-direction: column; gap: calc(20px * var(--k)); min-width: 0; }
  .start { margin: 0; max-width: calc(640px * var(--k)); font: 400 calc(14px * var(--k)) / calc(22px * var(--k)) var(--ui); letter-spacing: 0; color: var(--sec); }
  .else { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; font: 400 calc(14px * var(--k)) / calc(22px * var(--k)) var(--ui); letter-spacing: 0; color: var(--text); }
  .foot { flex: none; padding: 0 24px 16px 64px; }
  textarea { all: unset; box-sizing: border-box; display: block; width: 100%; min-height: calc(42px * var(--k)); max-height: 40vh; overflow-y: auto; padding: 10px 12px; border-radius: 6px; background: var(--l1); color: var(--text); font: 400 calc(14px * var(--k)) / calc(22px * var(--k)) var(--ui); white-space: pre-wrap; overflow-wrap: anywhere; cursor: text; user-select: text; -webkit-user-select: text; }
  textarea::placeholder { color: var(--muted); } textarea:focus { box-shadow: inset 0 0 0 1px var(--line); } textarea:disabled { cursor: default; }
  .foot .ui { display: flex; gap: 16px; margin-top: 8px; } .right { margin-left: auto; } .foot button:hover { color: var(--text); }
  .pick { position: relative; } .pick:hover { color: var(--text); } .pick:focus-within { color: var(--text); outline: 1px solid var(--outline); outline-offset: 3px; border-radius: 3px; }
  .pick select { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: default; }
  .down { position: absolute; bottom: calc(100px * var(--k)); left: 50%; transform: translateX(-50%); color: var(--text); z-index: 3; font-size: calc(12px * var(--k)); }
  @media (max-width: 760px) { .foot { padding-left: 40px; } }
</style>
