<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { app } from "../app.svelte";
  import { ask, copyText } from "../control";
  import { names, noun, program, type ViewKind } from "../views/detect";
  import { count, elapsed, plural } from "../format";
  import { keysOf } from "../shortcuts.svelte";
  import { fromBottom, menu, rise } from "../motion";
  import Mark from "../agent/Mark.svelte";
  import AgentView from "../agent/AgentView.svelte";
  import PromptCard from "./PromptCard.svelte";
  import ActionCard from "./ActionCard.svelte";
  import Tally from "./Tally.svelte";
  import AwsVault from "./AwsVault.svelte";
  import { sameKey } from "../session/login";
  import { isLight, save, settings } from "../settings.svelte";
  import type { Session } from "../session/session.svelte";
  import type { Area } from "../panes";
  import TablesView from "../db/TablesView.svelte";
  import Find from "./Find.svelte";
  import PaneBar from "./PaneBar.svelte";

  let { session: s, active, area, split }: { session: Session; active: boolean; area?: Area; split: boolean } = $props(); // `area` while it is on screen
  let page: HTMLElement;
  let head = $state(0);
  let always = $state(false), script = $state("");

  onMount(() => { void s.open(page); });
  $effect(() => { const on = !!area || s.opening, front = active; untrack(() => { s.setVisible(on); s.setFront(front); }); });
  $effect(() => { void [isLight(), settings.scale, settings.line, settings.font, settings.contrast, settings.optionIsMeta]; untrack(() => s.look()); });

  const e = $derived(s.ending), q = $derived(s.asking);
  let comparing = $state(false), pasted = $state("");
  const same = $derived(q?.kind === "host" && sameKey(pasted, q.print)), wrong = $derived(comparing && !!pasted.trim() && !same);
  $effect(() => { q; comparing = false; pasted = ""; });
  function menuKeys(ev: KeyboardEvent, close: () => void) {
    ev.stopPropagation();
    if (ev.key === "Escape") { ev.preventDefault(); close(); return; }
    const items = [...(ev.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
    if (step) { ev.preventDefault(); const at = items.indexOf(document.activeElement as HTMLElement); items[(at + step + items.length) % items.length]?.focus(); }
  }
  const forget = (host: string) => `ssh-keygen -R ${/^[\w.:-]+$/.test(host) ? host : `'${host}'`}`;
  const at = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

  // Once the program has ended there is no shell to type to, so plain keys answer the panel.
  function keys(ev: KeyboardEvent) {
    if (!active || app.covered || (ev.target as Element).closest?.(".side")) return;
    if (q?.kind === "host" && ev.metaKey && ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); if (!wrong) s.trust(); return; }
    if (s.offer && ev.metaKey && ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); void s.turnOnBlocks(always); }
    if (s.phase !== "ended" || ev.metaKey || ev.ctrlKey) return;
    if (ev.key === "Enter" && !(ev.target as Element).closest("button, input, textarea, select")) { ev.preventDefault(); s.retry(); }
    if (ev.key === "Escape") s.stopRetrying();
  }
</script>

<svelte:window onkeydowncapture={keys} onpointerdowncapture={(ev) => { if (s.menu && !(ev.target as Element).closest(".views, .acts")) s.menu = undefined; }} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="session" class:behind={!area} class:pane={split} hidden={!area && !s.opening} data-id={s.id} style:left="{(area?.x ?? 0) * 100}%" style:top="{(area?.y ?? 0) * 100}%" style:width="{(area?.w ?? 1) * 100}%" style:height="{(area?.h ?? 1) * 100}%"
  onfocusin={() => { if (area && !active) app.select(s); }} onpointerdowncapture={() => { if (area && !active) app.select(s); }}>
  <div class="tops" bind:offsetHeight={head}>
  {#if split}<PaneBar session={s} {active} />{/if}
  {#if s.plain && !s.full}
    <div class="ui plain">
      <b>Plain terminal</b><span>· blocks are off in this session, so tables and logs stay as they are printed</span>
      {#if s.server}<button onclick={() => s.turnOnBlocks(false)}>Turn on</button>{/if}
    </div>
  {/if}

  {#if s.talk}
    <div class="agent">
      <div class="ui"><span>{s.cwd} · running {elapsed(s.now - s.since)}</span><span class="which">
        {#if s.talk.agent !== "claude"}<button title="It can't show this conversation, so this one ends" onclick={() => s.ownScreen()}>End and use its own screen</button>{:else}<button aria-pressed={!s.own} onclick={() => s.showOwn(false)}>Conversation</button><button aria-pressed={s.own} title="Claude Code's own screen" onclick={() => s.showOwn(true)}>Original {keysOf("view")}</button>{/if}</span></div>
      <div class="cmd"><Mark of={s.talk.agent} />{s.command}</div>
    </div>
  {/if}
  {#if s.database && s.integrated && s.phase === "live"}
    <div class="ui base">
      <span><b>{s.cwd}</b>{#if s.conn!.production}{" · "}<b class="warn">production</b>{/if} · {s.conn!.writes ? "changes are allowed" : "only reads"}</span>
      <span class="which"><button aria-pressed={!s.browsing} onclick={() => s.showTables(false)}>Prompt{s.browsing ? ` ${keysOf("view")}` : ""}</button><button aria-pressed={s.browsing} onclick={() => s.showTables(true)}>Tables{s.browsing ? "" : ` ${keysOf("tables")}`}</button></span>
    </div>
  {/if}
  </div>
  {#if active && app.finding}<Find session={s} top={head} />{/if}

  <div class="page" class:under={s.talking || s.browsing} inert={s.talking || s.browsing} bind:this={page}>
    {#if !settings.welcomed && s === app.strip[0] && !s.remote && s.untouched}
      <div class="welcome" role="note">
        <div class="ui"><span>Welcome to Relay</span><button onclick={() => { settings.welcomed = true; save(); s.focus(); }}>Don't show again</button></div>
        <p>This is your normal shell. Each command and its output form a block, and tables, logs, JSON and Markdown get a readable view. The original text is always one key away: {keysOf("view")}.</p>
        <div class="keys">
          <button onclick={() => app.do("shortcuts")}><kbd>{keysOf("shortcuts")}</kbd> all shortcuts</button>
          <button onclick={() => app.do("quick-open")}><kbd>{keysOf("quick-open")}</kbd> connections and tabs</button>
          <button onclick={() => app.do("palette")}><kbd>{keysOf("palette")}</kbd> every command</button>
          <button onclick={() => app.do("new-tab")}><kbd>{keysOf("new-tab")}</kbd> new tab</button>
        </div>
        <div class="ui">This note hides after your first command.</div>
      </div>
    {/if}
    <div class="records"></div>
    <div class="live"><div class="host"></div></div>

    {#if s.offer}
      <div {@attach rise} class="panel float" role="dialog" aria-label="Turn on blocks and views?">
        <h2>Turn on blocks and views for this session?</h2>
        <p>Relay will type one line into the shell on {s.server}. It marks where each command starts and ends, for this session only{settings.suggest ? ", and reads that shell's last commands to suggest them at its prompt" : ""}. Nothing is installed or saved on the server.</p>
        {#if script}<pre>{script}</pre>{/if}
        <label><input type="checkbox" bind:checked={always} /> Always turn on for {s.server}</label>
        <div class="row">
          <button class="b primary" onclick={() => s.turnOnBlocks(always)}>Turn on <kbd>⌘↵</kbd></button>
          {#if !script}<button class="b" onclick={async () => (script = (await ask<{ script: string }>("blocks", settings.suggest)).script)}>Show what it runs</button>{/if}
          <button class="b" onclick={() => s.declineBlocks()}>Not for this session</button>
        </div>
      </div>
    {/if}

    {#if s.choice}
      <div {@attach rise} class="panel float" role="dialog" aria-label="How should Antigravity open?" tabindex="-1" onkeydown={(ev) => { if (ev.key === "Escape" || (ev.ctrlKey && ev.key === "c")) { ev.preventDefault(); s.send("\x03"); s.focus(); } }}>
        <h2><Mark of="antigravity" />How should Antigravity open?</h2>
        <p>Relay can show it as a conversation, like Claude Code: replies as text, edits as diffs, and questions you answer with a key. It is your own <code>agy</code>, with your sign-in and settings.</p>
        <p>There is no original screen to switch to in that conversation, and what only its own screen has isn't there.</p>
        <div class="row">
          <button class="b primary" {@attach (b) => { if (active && !app.covered) b.focus(); }} onclick={() => s.choose("relay")}>Relay's conversation</button>
          <button class="b" onclick={() => s.choose("own")}>Its own screen</button>
        </div>
        <p class="ui">Used from now on when you run <code>agy</code>. Esc cancels. You can change it in Settings → Assistant.</p>
      </div>
    {/if}

    <PromptCard session={s} {active} />

    {#if s.pending}
      {@const pending = s.pending}
      <div class="panel float" role="presentation">
        {#key pending}<ActionCard session={s} {pending} answer={(yes, command) => s.answerAction(yes, command)} take={active && !app.covered} />{/key}
      </div>
    {/if}

    {#if q?.kind === "host"}
      <div {@attach rise} class="panel float" role="dialog" aria-label={`First connection to ${q.host}`}>
        <h2>First connection to {q.host}</h2>
        <p>ssh has no record of this server's key. Compare it with the fingerprint your admin or provider gave you before you trust it.</p>
        <pre>{q.print}</pre>
        {#if comparing}
          <input class="paste" bind:value={pasted} aria-label="Fingerprint to compare" placeholder="Paste the fingerprint you were given" spellcheck="false" {@attach (i) => i.focus()} />
          {#if pasted.trim()}<p class:fail={wrong} class:good={same} role="status">{same ? "✓ They match." : "✗ They don't match. Don't connect until you know why."}</p>{/if}
        {/if}
        <div class="row">
          <button class="b primary" disabled={wrong} onclick={() => s.trust()}>Trust and connect <kbd>⌘↵</kbd></button>
          {#if !comparing}<button class="b" onclick={() => (comparing = true)}>Paste a fingerprint to compare</button>{/if}
          <button class="b" onclick={() => { s.send("\x03"); s.focus(); }}>Cancel <kbd>^C</kbd></button>
        </div>
        <p class="ui">Trust and connect types “yes” for you. You can also answer ssh directly.</p>
      </div>
    {:else if q?.kind === "code"}
      <div {@attach rise} class="panel float" role="status"><h2>One-time code</h2><p>Type the code from your authenticator. Relay never fills or stores one-time codes.</p></div>
    {/if}

    {#if e}
      <div {@attach rise} class="panel" role="status">
        {#if e.why === "exited"}
          <h2>The shell exited (code {e.code})</h2>
          <p>The session above is kept until you close the tab.</p>
        {:else if e.why === "failed"}
          <h2 class="fail">
            {#if !s.remote}The shell didn't start.{:else if e.message}{s.name} didn't start.{:else if e.refused?.why === "login"}Login failed for {s.name}.{:else if e.refused?.why === "signin"}Your AWS sign-in has expired.{:else if e.refused?.why === "keys"}aws found no keys for this profile.{:else if e.refused?.why === "changed"}Serious: the server's key has changed, so ssh refused to connect.{:else}Couldn't connect to {s.name}.{/if}
          </h2>
          {#if e.refused?.why === "changed" && !e.message}
            <p>Someone may be intercepting this connection. It can also happen when the server was rebuilt. Don't connect until someone who manages it confirms the new key.</p>
            {#if e.refused.print}<p>Key offered now: <code>{e.refused.print}</code></p>{/if}
            {#if e.refused.host}<p class="ui">Once it is confirmed, this makes ssh forget the old key: <code>{forget(e.refused.host)}</code></p>{/if}
          {:else}<p>{e.message || `The message above is from ${s.through || "its command"}.`}</p>{/if}
          {#if e.refused?.why === "keys" && s.conn}<div class="vault"><AwsVault profile={s.conn.awsProfile} open /></div>{/if}
        {:else if e.why === "closed"}
          <h2>{s.tunnel ? `The tunnel ${s.name} closed` : `The session on ${s.name} ended`}{e.code ? ` (code ${e.code})` : ""}</h2>
          <p>Everything above is kept until you close the tab.</p>
        {:else if e.why === "rest"}
          <h2>{s.name} was open here last time</h2>
          <p>Relay doesn't connect again by itself, because signing in may need you.</p>
        {:else}
          <h2>Connection to {s.name} dropped at {at(e.at)}</h2>
          <p>{e.left ? `Reconnecting in ${e.left} s · attempt ${e.attempt} of 5. ` : ""}Everything above stays in this tab. Commands that were running on the server may have stopped.</p>
        {/if}
        <div class="row">
          {#if e.why === "failed" && e.refused?.why === "signin" && s.conn}{@const conn = s.conn}<button class="b primary" onclick={() => app.open({ kind: "signin", conn })}>Sign in to AWS</button>{/if}
          {#if e.why === "failed" && e.refused?.why === "changed"}
            {#if e.refused.print}{@const print = e.refused.print}<button class="b" onclick={() => copyText(print)}>Copy fingerprint</button>{/if}
            {#if e.refused.host}{@const host = e.refused.host}<button class="b" onclick={() => copyText(forget(host))}>Copy the command</button>{/if}
          {/if}
          <button class="b" class:primary={!(e.why === "failed" && (e.refused?.why === "signin" || e.refused?.why === "changed"))} onclick={() => s.retry()}>{!s.remote ? "Restart shell" : e.why === "failed" ? "Try again" : e.why === "dropped" && e.left ? "Reconnect now" : e.why === "rest" ? "Connect" : "Reconnect"} <kbd>↵</kbd></button>
          {#if e.why === "dropped" && e.left}<button class="b" onclick={() => s.stopRetrying()}>Stop reconnecting <kbd>Esc</kbd></button>
          {:else}<button class="b" onclick={() => app.close(s)}>{split ? "Close pane" : "Close tab"} <kbd>{keysOf("close-tab")}</kbd></button>{/if}
        </div>
      </div>
    {/if}
  </div>

  {#if s.talking}<AgentView session={s} {active} top={head} />{/if}

  {#if s.browsing}<TablesView session={s} {active} top={head} />{/if}

  {#if s.menu}
    {@const r = s.menu.r}
    {@const now = s.shown.get(r)?.kind}
    {@const pick = (run: () => void) => { run(); s.menu = undefined; s.focus(); }}
    <div {@attach menu} {@attach (el) => { const b = el.getBoundingClientRect(), m = s.menu!; if (b.bottom > innerHeight - 8 && m.above - b.height > 8) el.style.top = `${m.above - b.height + (m.top - b.top)}px`; }} class="views float" role="menu" tabindex="-1" style:right="{s.menu.right}px" style:top="{s.menu.top}px" onkeydown={(ev) => menuKeys(ev, () => pick(() => {}))}>
      {#if s.menu.kind === "more"}
        <button role="menuitem" {@attach (b) => b.focus()} onclick={() => pick(() => s.copyCommand(r))}>Copy command <kbd>{keysOf("copy-command")}</kbd></button>
        <button role="menuitem" onclick={() => pick(() => s.runAgain(r))}>Run again</button>
        {#if s.askAbout}<button role="menuitem" onclick={() => pick(() => s.askAbout!(r))}>Ask</button>{/if}
      {:else}
        <button role="menuitem" {@attach (b) => b.focus()} onclick={() => pick(() => s.original(r))}>Show original this time <kbd>{keysOf("view")}</kbd></button>
        <button role="menuitem" onclick={() => pick(() => s.alwaysOriginal(r))}>Always show original for {program(r.command)}</button>
        {#each (Object.keys(names) as ViewKind[]).filter((k) => k !== now && (k !== "agent" || s.talks.has(r))) as k (k)}
          <button role="menuitem" onclick={() => pick(() => s.view(r, k, (ok) => { if (!ok) s.say(`This can't be read as ${noun(k) === k ? `a ${k}` : noun(k)}`); }))}>Show as {noun(k)}</button>
        {/each}
        {#if settings.original[program(r.command)]}<div class="ui">Set to always show the original. Change it in Settings, under Views.</div>{/if}
      {/if}
    </div>
  {/if}
  {#if s.notice}<div {@attach fromBottom} class="note float" role="status">{s.notice}</div>{/if}

  {#if s.gift && !s.notice}<div {@attach fromBottom} class="note float" role="status"><span>{s.gift.name} goes to your next command, if it runs {s.gift.programs.join(" or ")}</span><button onclick={() => app.takeBack(s)}>Cancel</button></div>{/if}

  {#if s.above && !s.full && !s.talk && !s.browsing}
    <div class="above" style:top="{head}px"><div class="ui"><span>{s.cwd} · running {elapsed(s.now - s.since)}<Tally session={s} /></span>{#if s.scrolledUp}<span>Scrolled up · still printing</span>{/if}</div><div>{s.above}</div></div>
  {/if}
  {#if s.selection.commands > 1}
    <div {@attach fromBottom} class="note float">
      <span>{plural(s.selection.lines, "line")} across {s.selection.commands} commands</span><span class="ui">⌘C copies them as shown, without Relay's captions</span>
      <button onclick={() => copyText(s.selected(true))}>Copy with $ prompts</button>
    </div>
  {:else if s.scrolledUp && s.fresh > 0 && !s.full && !s.talk && !s.browsing}
    <button {@attach fromBottom} class="note float" onclick={() => s.follow()}><span>↓ {count(s.fresh)} new {s.fresh === 1 ? "line" : "lines"}</span><span class="ui">Jump to latest {keysOf("latest")}</span></button>
  {/if}
</div>

<style>
  .behind { visibility: hidden; } /* laid out, so that a terminal in it can be drawn */
  .pane { overflow: hidden; }
  .welcome { max-width: 640px; margin-bottom: 30px; display: flex; flex-direction: column; gap: 10px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); letter-spacing: 0; color: var(--text); cursor: default; user-select: none; -webkit-user-select: none; }
  .welcome p { margin: 0; }
  .welcome > :first-child { display: flex; justify-content: space-between; }
  .welcome > :first-child button { color: var(--text); }
  .welcome .keys { display: flex; flex-wrap: wrap; gap: 6px 24px; }
  .welcome button:hover { text-decoration: underline; text-underline-offset: 3px; }
  .agent { flex: none; padding: 4px 24px 12px 64px; user-select: none; -webkit-user-select: none; }
  .agent .ui { display: flex; justify-content: space-between; margin-bottom: 4px; }
  .agent .cmd { font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tops { flex: none; }
  .base { padding: 4px 24px 8px 64px; display: flex; justify-content: space-between; gap: 16px; user-select: none; -webkit-user-select: none; white-space: nowrap; overflow: hidden; }
  .base b { font-weight: 400; color: var(--text); } .base .warn { color: var(--warn); }
  .which { display: flex; gap: 20px; } .which button:hover, .which button[aria-pressed="true"] { color: var(--text); }
  .under { visibility: hidden; }
  .views { position: fixed; z-index: 6; width: 300px; padding: 6px; font: 400 13px/20px var(--ui); }
  .views button { width: 100%; padding: 6px 10px; border-radius: 4px; color: var(--text); display: flex; justify-content: space-between; }
  .views button:hover, .views button:focus-visible { background: var(--l1); outline: none; }
  .views .ui { padding: 6px 10px; }
  .plain { flex: none; padding: 4px 24px 8px 64px; display: flex; gap: 4px; }
  .plain b { font-weight: 400; color: var(--text); }
  .plain button { margin-left: auto; color: var(--text); }
  .float.panel { margin: 10px 0 0; max-width: 680px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
  .float.panel p { margin: 0; }
  label { display: flex; gap: 8px; align-items: center; }
  pre { margin: 0; max-height: 240px; overflow: auto; background: var(--bg); border-radius: 4px; padding: 8px 12px; font: 400 12px/18px var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
  .fail { color: var(--err) !important; } .good { color: var(--accent); }
  .vault { margin-bottom: 12px; }
  .paste { all: unset; background: var(--bg); border-radius: 4px; padding: 8px 12px; font: 400 12px/18px var(--mono); color: var(--text); user-select: text; -webkit-user-select: text; }
  .paste:focus { outline: 1px solid var(--accent); }
  button:disabled { opacity: 0.5; }
  .above { position: absolute; top: 0; left: 64px; right: 24px; background: var(--bg); padding: 4px 0 12px; z-index: 1; font: 500 calc(13px * var(--k)) / calc(20px * var(--k)) var(--mono); color: var(--text); }
  .above > div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .above .ui { font-family: var(--ui); font-weight: 400; display: flex; justify-content: space-between; margin-bottom: 4px; }
  .note { position: absolute; bottom: 24px; left: 50%; transform: translateX(-50%); display: flex; gap: 12px; align-items: center; color: var(--text); white-space: nowrap; z-index: 3; }
  .note button { color: var(--text); margin-left: 8px; }
  @media (max-width: 760px) { .plain, .agent { padding-left: 40px; } .above { left: 40px; } }
</style>
