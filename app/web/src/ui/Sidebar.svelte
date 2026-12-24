<script lang="ts">
  import { untrack } from "svelte";
  import { back, fade, forward, fromRight, room } from "../motion";
  import { keysOf } from "../shortcuts.svelte";
  import { app, tunnelState } from "../app.svelte";
  import { groups, kinds, needs } from "../connections";
  import { save, settings } from "../settings.svelte";
  import type { Connection } from "../session/session.svelte";
  import { vault } from "../vault.svelte";
  import Connect from "../assist/Connect.svelte";
  import Assistant from "../assist/Assistant.svelte";
  import Vault from "./Vault.svelte";
  import ConnectionForm from "./ConnectionForm.svelte";

  let aside: HTMLElement;
  let text = $state(""), picked = $state(""), search: HTMLInputElement | undefined = $state(), list: HTMLElement | undefined = $state();
  const open = $derived([...app.strip.filter((t) => !t.tunnel), ...app.tabs.filter((t) => t.tunnel)].flatMap((t, i) => (t.conn ? [{ conn: app.connections.find((c) => c.id === t.conn!.id) ?? t.conn, tab: t, n: i + 1 }] : [])));
  const shown = $derived(groups(app.connections, text, settings.folded));
  // A connection can be listed twice, as an open tab and in its folder, so rows have their own names.
  const rows = $derived([...(text.trim() ? [] : open.map((o) => ({ key: `tab-${o.tab.id}`, conn: o.conn }))), ...shown.flatMap((g) => (g.folded ? [] : g.list.map((conn) => ({ key: conn.id, conn }))))]);
  const now = $derived(rows.find((r) => r.key === picked) ?? (text.trim() ? rows[0] : undefined));
  const lacks = (c: Connection) => needs(c).filter((p) => app.missing.includes(p));
  const locked = $derived(vault.known && vault.state.exists && !vault.state.unlocked);

  $effect(() => { if (app.sidebar && app.side === "connections" && !app.editing && !untrack(() => app.covered)) (app.connections.length ? search : list)?.focus(); });
  // Asked for while it was already showing, it takes the keyboard from the terminal.
  $effect(() => {
    void app.called;
    const now = document.activeElement;
    if (untrack(() => app.covered) || (aside.contains(now) && now!.tagName !== "BUTTON")) return;
    const first = (what: string) => aside.querySelector<HTMLElement>(what);
    (first('[role="alertdialog"]') ?? first("textarea, input:not([type=checkbox])") ?? first('[tabindex="0"], .part .b'))?.focus();
  });
  $effect(() => { void app.checkTools(app.connections.flatMap(needs)); });
  $effect(() => { if (now) list?.querySelector(`[data-key="${now.key}"]`)?.scrollIntoView({ block: "nearest" }); });

  function go(c: Connection, fresh: boolean, key = "") {
    if (c.protocol === "rdp") return;
    if (c.protocol === "tunnel") return app.switch(c);
    const tab = key.startsWith("tab-") ? app.tabs.find((t) => `tab-${t.id}` === key) : app.tabs.find((t) => t.conn?.id === c.id);
    if (tab && !fresh) { app.select(tab); tab.focus(); } else void app.connect(c);
  }
  const fold = (f: string) => { settings.folded = { ...settings.folded, [f]: !settings.folded[f] }; save(); };
  function onkeydown(e: KeyboardEvent) {
    if (app.editing || app.side !== "connections") return;
    const typing = e.target === search, step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && !e.metaKey) { const i = now ? rows.indexOf(now) : step > 0 ? -1 : rows.length; if (rows.length) picked = rows[(i + step + rows.length) % rows.length].key; if (!typing || !text) list?.focus(); }
    else if (e.key === "Escape") { if (text) text = ""; else app.current?.focus(); }
    else if (e.key === "Enter" && now && (typing || e.target === list)) go(now.conn, e.metaKey, now.key);
    else if (e.metaKey && e.key === "Backspace" && now && !typing) app.deleting = now.conn;
    else if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    else if (e.key === "/") search?.focus();
    else if (e.key.toLowerCase() === "e" && now) app.edit(now.conn);
    else if (e.key.toLowerCase() === "n") app.edit();
    else return;
    e.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside class="side" bind:this={aside} aria-label={{ assistant: "Assistant", vault: "Vault", connections: "Connections" }[app.side]} {onkeydown} {@attach fromRight}>
  <nav class="rail" aria-label="Sidebar sections">
    <button class:on={app.side === "assistant"} aria-pressed={app.side === "assistant"} aria-label={`Assistant ${keysOf("assistant")}`} title={`Assistant ${keysOf("assistant")}`} onclick={() => app.do("assistant")}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v7.2h-5.4L4.6 13.5v-2.8H2.5z" /></svg>
    </button>
    <button class:on={app.side === "connections"} aria-pressed={app.side === "connections"} aria-label={`Connections ${keysOf("connections")}`} title={`Connections ${keysOf("connections")}`} onclick={() => app.do("connections")}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2.5" width="10" height="4" rx="1" /><rect x="3" y="9.5" width="10" height="4" rx="1" /><path d="M5.5 4.5h.01M5.5 11.5h.01" /></svg>
    </button>
    <button class:on={app.side === "vault"} aria-pressed={app.side === "vault"} aria-label={`Vault${locked ? " · locked" : ""} ${keysOf("vault")}`} title={`Vault${locked ? " · locked" : ""} ${keysOf("vault")}`} onclick={() => app.do("vault")}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7.2" width="10" height="6.3" rx="1.2" /><path d="M5.2 7.2V5.2a2.8 2.8 0 0 1 5.6 0v2" /><circle cx="8" cy="10.3" r="0.9" fill="currentColor" stroke="none" /></svg>
      {#if locked}<i class="lockdot" aria-hidden="true"></i>{/if}
    </button>
    <button class="hide" title={`Hide the sidebar ${keysOf("sidebar")}`} aria-label="Hide the sidebar" onclick={() => app.do("sidebar")}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5v11M8 5l3 3-3 3" /></svg>
    </button>
  </nav>
  <div class="pane">
    {#if app.side === "vault"}<div class="part" {@attach forward}><Vault /></div>
    {:else if app.side === "assistant"}{#if app.current}{#key app.current.id}<div class="part" {@attach fade}>{#if settings.connected[app.sideChat?.agent ?? settings.agent]}<Assistant session={app.current} />{:else}<Connect session={app.current} />{/if}</div>{/key}{/if}
    {:else if app.editing}
      {#key app.editing}<div class="part" {@attach forward}><ConnectionForm start={app.editing} /></div>{/key}
    {:else}<div class="part" {@attach back}>
      {#if app.connections.length}
        <label class="search"><input bind:this={search} bind:value={text} aria-label="Search connections" placeholder="Search connections" spellcheck="false" autocomplete="off" /><span class="ui">/</span></label>
      {/if}
      <div class="list" role="listbox" tabindex="0" aria-label="Connections" bind:this={list}>
        {#if app.problem}<p class="bad">Your connections couldn't be read. Nothing was changed.</p><p class="ui">{app.problem}</p>
        {:else if !app.connections.length}
          <p>No saved connections yet.</p>
          <p class="ui">Save a server, an AWS instance or any command that opens a shell, and open it from here or with {keysOf("quick-open")}.</p>
        {:else if !shown.length}<p>Nothing matches “{text.trim()}”</p>{/if}
        {#if open.length && !text.trim()}
          <div class="ui group">Open</div>
          {#each open as o (o.tab.id)}{@render row(o.conn, `tab-${o.tab.id}`, [o.conn.folder, o.tab.tunnel ? "" : `Tab ${o.n}`].filter(Boolean).join(" · "))}{/each}
        {/if}
        {#each shown as g (g.folder)}
          {#if g.folder || shown.length > 1 || open.length}<button class="ui group" aria-expanded={!g.folded} onclick={() => fold(g.folder)}><i class="chev" class:shut={g.folded}>▾</i> {g.name}{g.folded ? ` · ${g.list.length}` : ""}</button>{/if}
          {#if !g.folded}<div transition:room>{#each g.list as c (c.id)}{@render row(c, c.id, kinds[c.protocol] ?? c.protocol)}{/each}</div>{/if}
        {/each}
      </div>
      <div class="row foot">
        <button class="b" class:primary={!app.connections.length && !app.problem} onclick={() => app.edit()} disabled={!!app.problem}>New <kbd>{keysOf("new-connection")}</kbd></button>
        <button class="b" onclick={() => app.do("import")} disabled={!!app.problem}>Import…</button>
        <button class="b" onclick={() => app.do("backup")} disabled={!!app.problem}>Back up…</button>
        <button class="b" onclick={() => app.do("restore")} disabled={!!app.problem}>Restore…</button>
      </div></div>
    {/if}
  </div>
</aside>

{#snippet row(c: Connection, key: string, end: string)}
  {@const on = now?.key === key}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="item" class:on role="option" tabindex="-1" aria-selected={on} data-key={key} onclick={() => { picked = key; }} ondblclick={(e) => go(c, e.metaKey, key)}>
    <div class="line"><span class="name" class:off={c.protocol === "rdp"}>{c.name}</span>{#if c.protocol === "tunnel"}{@const t = tunnelState(app.tunnel(c))}
      <button class="ui turn" role="switch" aria-checked={t.on} aria-label={`${c.name}, ${t.word}`} ondblclick={(e) => e.stopPropagation()} onclick={() => app.switch(c)}><span class:bad={t.bad}>{t.word}</span><i class:on={t.on} class:live={t.word === "On"}></i></button>
      {:else}<span class="ui">{end}</span>{/if}</div>
    {#if lacks(c).length}<div class="ui"><span class="bad">Not installed: {lacks(c).join(", ")}</span></div>{/if}
    {#if on}<div {@attach fade}>
      {#if c.protocol === "rdp"}<div class="ui">Remote Desktop isn't available in this version. The connection is kept.</div>
      {:else}<code>{c.run}</code>{/if}
      <div class="ui does">
        {#if c.protocol === "tunnel"}
          {@const t = app.tunnel(c)}
          <button onclick={() => app.switch(c)}>↵ {tunnelState(t).on ? "Turn off" : "Turn on"}</button>{#if t}<button onclick={() => app.select(t)}>Show its output</button>{/if}<button onclick={() => app.edit(c)}>E Edit</button>
        {:else if c.protocol !== "rdp"}
          <button onclick={() => go(c, false, key)}>↵ {key.startsWith("tab-") ? "Go to tab" : "Open"}</button><button onclick={() => go(c, true)}>⌘↵ New tab</button><button onclick={() => app.edit(c)}>E Edit</button>
        {/if}
        <button onclick={() => (app.deleting = c)}>⌘⌫ Delete</button>
      </div></div>
    {/if}
  </div>
{/snippet}

<style>
  .side { width: 400px; flex: none; background: var(--l1); display: flex; min-height: 0; }
  .rail { width: 44px; flex: none; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px 0; overflow-y: auto; }
  .rail button { position: relative; width: 34px; height: 34px; flex: none; display: grid; place-items: center; border-radius: 4px; color: var(--muted); }
  .rail button:hover { background: var(--l2); color: var(--text); }
  .rail button.on { color: var(--text); }
  .rail button.on::before { content: ""; position: absolute; left: 0; top: 50%; transform: translateY(-50%); width: 2px; height: 18px; border-radius: 1px; background: var(--accent); }
  .rail svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; }
  .rail .hide { margin-top: auto; }
  .lockdot { position: absolute; top: 5px; right: 5px; width: 5px; height: 5px; border-radius: 50%; background: var(--warn); }
  .pane { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  .part { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .chev { display: inline-block; font-style: normal; transition: rotate 0.16s; } .chev.shut { rotate: -90deg; }
  .side :global(.search) { display: flex; align-items: center; margin: 8px 16px 0; background: var(--bg); border-radius: 4px; padding: 6px 10px; }
  .side :global(.search:focus-within) { outline: 1px solid var(--accent); }
  .side :global(.search input) { all: unset; flex: 1; min-width: 0; color: var(--text); user-select: text; -webkit-user-select: text; }
  .side :global(.search input::placeholder) { color: var(--muted); }
  .side :global(.list) { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 8px 12px; outline: none; }
  .list p { margin: 12px 8px; color: var(--text); overflow-wrap: anywhere; }
  .list p.ui { color: var(--muted); }
  .group { display: block; padding: 14px 8px 6px; }
  button.group:hover { color: var(--text); }
  .side :global(.item) { padding: 5px 8px; border-radius: 4px; }
  .side :global(.item:hover), .side :global(.item.on) { background: var(--l2); }
  .side :global(.list:focus-visible .item.on) { box-shadow: inset 2px 0 var(--accent); }
  .side :global(.line) { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; }
  .side :global(.name) { color: var(--text); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name.off { color: var(--muted); }
  .side :global(.item .line .ui) { white-space: nowrap; }
  code { display: block; margin: 4px 0; color: var(--sec); font-size: calc(12px * var(--k)); line-height: calc(18px * var(--k)); overflow-wrap: anywhere; white-space: pre-wrap; }
  .side :global(.does) { display: flex; gap: 14px; padding: 2px 0; }
  .side :global(.does button:hover) { color: var(--text); }
  .bad { color: var(--err); }
  .turn { display: flex; align-items: center; gap: 8px; flex: none; } .turn:hover { color: var(--text); }
  .turn i { width: 22px; height: 12px; border-radius: 6px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--muted); position: relative; transition: background-color 0.16s, box-shadow 0.16s; }
  .turn i::after { content: ""; position: absolute; left: 3px; top: 3px; width: 6px; height: 6px; border-radius: 50%; background: var(--muted); transition: translate 0.16s, background-color 0.16s; }
  .turn i.on::after { translate: 10px; background: var(--text); }
  .turn i.live { background: var(--ansi-2); box-shadow: none; } .turn i.live::after { background: var(--bg); }
  .side :global(.foot) { padding: 12px 16px; }
  .foot button:disabled { opacity: 0.5; }
  @media (max-width: 900px) { .side { position: absolute; right: 0; top: 0; bottom: 0; z-index: 4; max-width: 100%; box-shadow: -12px 0 32px var(--shadow); } }
</style>
