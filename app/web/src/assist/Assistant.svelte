<script lang="ts">
  // The assistant in the sidebar: what was said and done, what waits for a yes, and what goes with a message.
  import { onMount, untrack } from "svelte";
  import { app } from "../app.svelte";
  import { elapsed } from "../format";
  import { fade, fromBottom, rise, room } from "../motion";
  import type { Session } from "../session/session.svelte";
  import { helpers, settings, type Helper } from "../settings.svelte";
  import { agents } from "../agent/agents";
  import Thinking from "../agent/Thinking.svelte";
  import { keysOf } from "../shortcuts.svelte";
  import { markdown } from "../views/markdown";
  import MarkdownView from "../views/MarkdownView.svelte";
  import type { Frame } from "../views/Rows.svelte";
  import Mark from "../agent/Mark.svelte";
  import ApproveCard from "./ApproveCard.svelte";
  import { here, look, models } from "./found.svelte";
  import ModelPick from "./ModelPick.svelte";
  import { fixCommand, shared, type Reply } from "./chat";
  let { session: s }: { session: Session } = $props();

  const c = untrack(() => app.chat(s));
  let page: HTMLElement, inner: HTMLElement, field: HTMLTextAreaElement, frame: Frame | undefined = $state.raw();
  let following = true, away = $state(false), reviewing = $state(false), now = $state(Date.now());

  const end = () => { if (following && page && c.items.length) page.scrollTop = page.scrollHeight; };
  onMount(() => {
    frame = s.frameIn(page, end);
    const seen = new ResizeObserver(end);
    seen.observe(inner); seen.observe(page);
    if (!app.covered && !c.ask) field.focus();
    void look(false);
    const tick = setInterval(() => { if (c.running) now = Date.now(); }, 500);
    return () => { seen.disconnect(); clearInterval(tick); };
  });
  // Where the tab is changes with what runs in it.
  $effect(() => { void [s.command, s.phase, s.away, s.dialled, s.tab, s.conn, app.connections]; const t = setTimeout(() => void c.check().catch(() => { c.place = undefined; }), 250); return () => clearTimeout(t); });
  $effect(() => { void c.text; field.style.height = "0"; field.style.height = `${field.scrollHeight}px`; });
  $effect(() => { if (c.about) field.focus(); });

  const p = $derived(c.place), WHO = $derived(c.who), missing = $derived(!!here.agents && !here.agents[c.agent]), old = $derived(here.agents?.[c.agent]?.old);
  const others = $derived(helpers.filter((h) => settings.connected[h]));
  // Text that has stopped growing counts as thinking after a moment.
  let quiet = $state(false);
  $effect(() => {
    const last = c.items.at(-1);
    if (!c.working || c.ask || c.running) { quiet = false; return; }
    if (last?.kind === "reply") quiet = false;
    const t = setTimeout(() => (quiet = true), last?.kind === "reply" ? 1200 : 100);
    return () => clearTimeout(t);
  });
  const failed = $derived(!!s.recs && !s.running && (c.newest?.exitCode ?? 0) > 0);
  const tries = $derived([failed ? "Why did the last command fail?" : c.newest ? "Explain the last command's output" : "What is in this folder?", "What is using port 8080?", app.connections[0] ? `Connect to ${app.connections[0].name}` : "Add a connection to a server", "Switch to the light theme"]);
  const about = $derived(c.about ? c.about.command || "output" : "");
  const newest = $derived(c.about ?? (void [s.command, c.items, reviewing], c.newest));
  const fix = $derived(c.explainFor && !c.working ? fixCommand([...c.items].reverse().find((i) => i.kind === "reply")?.text ?? "") : undefined);

  function send(text = c.text) {
    if (!text.trim()) return;
    if (text === c.text) c.text = "";
    following = true; reviewing = false;
    void c.send(text);
  }
  function keys(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); if (!c.ask) send(); }
    else if (e.key === "Escape") { e.preventDefault(); if (reviewing) reviewing = false; else s.focus(); }
  }
  // A question that comes takes the keyboard; the field gets it back.
  let asked = false;
  $effect(() => { const on = !!c.ask; if (asked && !on) queueMicrotask(() => { if (document.activeElement === document.body) field?.focus(); }); asked = on; });
  const read = (r: Reply) => markdown(r.text.split("\n"), true);
  let top = 0;
  // Only going up leaves the end; text that grows below doesn't.
  const scrolled = () => { if (!page) return; const at = page.scrollTop; if (page.scrollHeight - page.clientHeight - at < 8) following = true; else if (at < top - 1) following = false; top = at; away = !following; };
  const first = (text: string) => { const l = text.trimEnd().split("\n"); return l.length > 12 ? [...l.slice(0, 4), `… ${l.length - 10} more lines …`, ...l.slice(-6)].join("\n") : l.join("\n"); };
  const preview = $derived(reviewing && newest ? first(newest === s.recorder.cur ? s.liveText(12) : newest.pieces.map((x) => x.text).join("\n")) : "");
</script>

<div class="assist">
  <header>
    <div class="line">{#if others.length > 1}<label class="pick who" title="Another agent begins a new conversation"><b><Mark of={c.agent} />{WHO}</b><svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M1.5 3 4 5.5 6.5 3" /></svg>
      <select aria-label="Agent" value={c.agent} onchange={(e) => { app.enlist(e.currentTarget.value as Helper); field.focus(); }}>{#each others as h (h)}<option value={h}>{agents[h].name}</option>{/each}</select></label>{:else}<b><Mark of={c.agent} />{WHO}</b>{/if}{#if c.items.length}<button class="ui" onclick={() => { c.clear(); field.focus(); }}>New conversation</button>{/if}</div>
    <div class="ui">Sees and acts on <em>{!p || p.place !== "unknown" ? `${c.name}${p?.place === "remote" ? (s.through === "aws" ? " over AWS" : s.conn?.protocol === "command" ? "" : " over SSH") : " on this Mac"}` : "an unknown shell"}</em> · the tab in front, or any open tab it names</div>
    {#if p?.production}<div class="ui warn">Production · every command asks first</div>
    {:else if p?.place === "unknown" && s.phase === "live" && s.running}<div class="ui warn">Relay can't tell where this shell is running, so it's treated as remote: every command asks first.</div>{/if}
  </header>

  <div class="talk" bind:this={page} onscroll={scrolled}>
    <div class="inner" bind:this={inner}>
      {#if missing}
        <div class="hello"><b>{WHO} isn't installed</b><p>The assistant is your own {WHO}, and your shell doesn't find it. Install it, run <code>{agents[c.agent].runs}</code> in a tab once to sign in, and come back.</p>
          <div class="row"><button class="b" onclick={() => void look(true)}>Check again</button></div></div>
      {:else if old}
        <div class="hello"><b>{WHO} needs an update</b><p>Version {old} can't be kept to Relay's tools. Run <code>{agents[c.agent].runs} update</code> in a tab.</p><div class="row"><button class="b" onclick={() => void look(true)}>Check again</button></div></div>
      {:else if !c.items.length}
        <div class="hello"><b>Ask about this session</b><p>{WHO} sees this tab and can propose commands. It can also change Relay's settings and your saved connections. Anything that matters asks you first.</p>
          <div class="ui">Try</div>{#each tries as t (t)}<button onclick={() => send(t)}>{t}</button>{/each}</div>
      {/if}
      {#each c.items as i, at (at)}
        {#if i.kind === "you"}<section {@attach rise}><div class="ui">You</div><div class="said">{i.text}</div></section>
        {:else if i.kind === "reply"}
          {#if i.text.trim()}{@const doc = read(i)}<section>{#if c.items[at - 1]?.kind !== "reply"}<div class="ui"><Mark of={c.agent} />{WHO}</div>{/if}
            {#if doc && frame}<MarkdownView {doc} source={i.text.split("\n")} {frame} leave={() => {}} />{:else}<div class="plain">{i.text}</div>{/if}</section>{/if}
        {:else if i.kind === "did"}
          {#if i.state !== "running"}<div class="did ui" {@attach rise}><span class="mark" aria-hidden="true">▸</span><span>{#if i.go}<button title="Show it in the session" onclick={i.go}>{i.title}</button>{:else}{i.title}{/if}{#if i.note}&nbsp;· {i.note}{/if}{#if i.undo}&nbsp;· <button class="undo" onclick={i.undo}>Undo</button>{/if}</span></div>{/if}
        {:else}
          <div class="note" class:bad={i.bad} {@attach rise}><b>{i.title}</b><span>{i.text}</span>{#if i.said}<pre>{i.said}</pre>{/if}
            {#if i.again && at === c.items.length - 1}{@const again = i.again}<div class="row"><button class="b" onclick={() => send(again)}>Try again</button></div>{/if}</div>
        {/if}
      {/each}
      {#if fix && c.explainFor}
        <div class="fix" role="region" aria-label="Suggested fix">
          <div class="ui">Suggested fix for <code>{c.explainFor.command}</code></div>
          <pre><i>$</i> {fix}</pre>
          <div class="row"><button class="b primary" onclick={() => void c.runFix(fix)}>Run fix</button></div>
        </div>
      {/if}
      {#if c.ask}{#key c.ask}<ApproveCard session={c.askTab} ask={c.ask} take={!app.covered} />{/key}
      {:else if c.running}
        <div class="going" {@attach fade}><div class="head">Running on {p?.place === "mac" ? "this Mac" : c.name} · {elapsed(Math.max(0, now - c.running.since))}</div><code>{c.running.command}</code><div class="ui">{c.running.how[0].toUpperCase() + c.running.how.slice(1)}</div></div>
      {:else if quiet}<Thinking of={c.agent} />{/if}
      {#if c.waits}<div class="ui">Sends next: {c.waits}</div>{/if}
    </div>
  </div>
  {#if away}<button {@attach fromBottom} class="float down" onclick={() => { following = true; end(); }}>↓ Latest</button>{/if}

  <div class="foot">
    <div class="ui share"><span>Shares: {shared(c.shares, about)}</span><button aria-expanded={reviewing} onclick={() => (reviewing = !reviewing)}>{reviewing ? "Close" : "Review"}</button></div>
    {#if reviewing}
      <div class="review" transition:room>
        <label><input type="checkbox" bind:checked={c.shares.host} /><span class="keep">Host and directory</span><span class="ui">{c.name} · {s.cwd}</span></label>
        <label><input type="checkbox" bind:checked={c.shares.last} />{c.about ? "This command and its output" : "The last command and its output"}</label>
        {#if c.shares.last && newest}<pre>$ {newest.command}{preview ? `\n${preview}` : ""}</pre>{/if}
        {#if c.about}<button class="ui" onclick={() => (c.about = undefined)}>Use the newest command instead</button>{/if}
        <label><input type="checkbox" bind:checked={c.shares.earlier} />Earlier commands in the tab</label>
        <div class="ui">Vault entries, typed passwords and environment variables are never sent. What {WHO} runs here it can read.</div>
      </div>
    {/if}
    <textarea bind:this={field} bind:value={c.text} rows="1" spellcheck="false" aria-label="Message the assistant" disabled={missing || !!old} onkeydown={keys} placeholder={c.ask ? "Answer above to continue" : `Ask ${WHO} about this session`}></textarea>
    <div class="ui keys"><span>↵ send</span>
      <label class="pick model" title="The model, from your next message on"><span>{models(c.agent).find(([id]) => id === settings.model[c.agent])?.[1] ?? settings.model[c.agent]}</span><svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M1.5 3 4 5.5 6.5 3" /></svg>
        <ModelPick of={c.agent} then={() => field.focus()} /></label>{#if c.working}<button onclick={() => app.do("assist-over")}>Take over {keysOf("assist-over")}</button><button onclick={() => app.do("assist-stop")}>Stop {keysOf("assist-stop")}</button>{/if}</div>
  </div>
</div>

<style>
  .assist { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; --track: 0; }
  header { padding: 10px 16px 8px; display: flex; flex-direction: column; gap: 3px; }
  .line { display: flex; justify-content: space-between; align-items: baseline; } b { font-weight: 500; color: var(--text); }
  em { font-style: normal; color: var(--text); } .warn { color: var(--warn); }
  .talk { flex: 1; min-height: 0; overflow: hidden auto; padding: 8px 16px 12px; display: flex; flex-direction: column; overflow-anchor: none; user-select: text; -webkit-user-select: text; }
  .talk::-webkit-scrollbar { width: 10px; } .talk::-webkit-scrollbar-thumb { background: var(--line); border-radius: 5px; border: 2px solid var(--l1); }
  .inner { margin-top: auto; display: flex; flex-direction: column; gap: 16px; min-width: 0; }
  .inner:has(.hello) { margin-top: 12px; }
  .talk :global(.doc) { font-size: calc(13px * var(--k)); line-height: calc(20px * var(--k)); }
  .hello { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; } .hello p { margin: 0; } .hello .ui { margin-top: 8px; }
  .hello > button { color: var(--text); padding: 3px 0; } .hello > button:hover { text-decoration: underline; text-underline-offset: 3px; }
  section { min-width: 0; } section > .ui { margin-bottom: 3px; user-select: none; -webkit-user-select: none; }
  .said { font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  .plain { white-space: pre-wrap; overflow-wrap: anywhere; }
  .did { display: flex; gap: 6px; overflow-wrap: anywhere; } .did > span:last-child { min-width: 0; } .did + .did { margin-top: -10px; } .mark { flex: none; }
  .did button:hover, header button:hover, .keys button:hover, .review > button:hover { color: var(--text); } .undo { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
  .note { display: flex; flex-direction: column; gap: 4px; overflow-wrap: anywhere; } .bad b { color: var(--err); } .note .row { margin-top: 6px; }
  .note pre, .review pre, .fix pre { margin: 0; max-height: 200px; overflow: auto; background: var(--bg); border-radius: 4px; padding: 6px 10px; font: 400 calc(12px * var(--k)) / calc(17px * var(--k)) var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
  .fix { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
  .fix code { color: var(--text); overflow-wrap: anywhere; } .fix i { font-style: normal; color: var(--muted); } .fix .row { margin-top: 0; }
  .going { display: flex; flex-direction: column; gap: 4px; } .head { font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); color: var(--text); } .going code { font-size: calc(13px * var(--k)); white-space: pre-wrap; overflow-wrap: anywhere; }
  .down { position: absolute; bottom: calc(110px * var(--k)); left: 50%; transform: translateX(-50%); color: var(--text); font-size: calc(12px * var(--k)); z-index: 2; }
  .foot { flex: none; padding: 4px 16px 12px; }
  .share { display: flex; justify-content: space-between; gap: 12px; } .share span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .share button { color: var(--text); flex: none; }
  .review { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; align-items: stretch; } .review label { display: flex; align-items: center; gap: 8px; color: var(--text); } .keep { flex: none; } .review label .ui { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  textarea { all: unset; box-sizing: border-box; display: block; width: 100%; margin-top: 8px; min-height: calc(40px * var(--k)); max-height: 30vh; overflow-y: auto; padding: 10px 12px; border-radius: 6px; background: var(--bg); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; cursor: text; user-select: text; -webkit-user-select: text; }
  textarea::placeholder { color: var(--muted); } textarea:focus { box-shadow: inset 0 0 0 1px var(--outline); }
  .keys { display: flex; gap: 16px; margin-top: 8px; } .keys { white-space: nowrap; }
  .pick { position: relative; display: flex; align-items: center; gap: 4px; border-radius: 3px; min-width: 0; } .pick:hover { color: var(--text); } .pick:focus-within { color: var(--text); outline: 1px solid var(--outline); outline-offset: 3px; }
  .model { margin-right: auto; } .model span { overflow: hidden; text-overflow: ellipsis; } .pick svg:not(:global(.mark-of)) { flex: none; }
  .pick :global(select) { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: default; }
</style>
