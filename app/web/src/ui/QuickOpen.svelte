<script lang="ts">
  import { list as arrive } from "../motion";
  import { actions, app, label, tunnelState } from "../app.svelte";
  import { keysOf } from "../shortcuts.svelte";
  import { kinds } from "../connections";
  import { plural } from "../format";
  import type { Session } from "../session/session.svelte";

  let { palette }: { palette: boolean } = $props();
  interface Item { group: string; title: string; mono?: boolean; note?: string; end?: string; run: (fresh: boolean) => void; off?: boolean }

  let text = $state(""), at = $state(0), input: HTMLInputElement, list: HTMLElement;
  $effect(() => input.focus());
  const close = () => app.dismiss();
  const tabOf = (s: Session) => app.strip.findIndex((t) => app.panes(t).includes(s));

  // Newest first, each command once.
  const recent = app.tabs.flatMap((t) => t.recs.filter((r) => r.kind === "command" && r.command))
    .sort((a, b) => b.startedAt - a.startedAt).filter((x, i, all) => all.findIndex((y) => y.command === x.command) === i).slice(0, 200);

  const all: Item[] = $derived(palette
    ? actions.map((a) => ({ group: a.group, title: a.title, note: a.note?.(), end: keysOf(a.id), run: () => app.do(a.id) }))
    : [
        ...app.connections.map((c): Item => {
          const tunnel = c.protocol === "tunnel", there = tunnel ? undefined : app.tabs.find((t) => t.conn?.id === c.id), open = there ? tabOf(there) : -1, rdp = c.protocol === "rdp";
          return { group: "Connections", title: c.name, note: rdp ? kinds.rdp : [kinds[c.protocol], c.folder].filter(Boolean).join(" · "), off: rdp,
            end: rdp ? "Not available in this version" : open >= 0 ? `Open in tab ${open + 1}` : tunnel ? tunnelState(app.tunnel(c)).word : c.protocol === "ssh" ? `${c.user}@${c.host}` : c.database || c.instance || c.command,
            run: (fresh) => (there && !fresh ? app.select(there) : tunnel ? app.switch(c) : void app.connect(c)) };
        }),
        ...app.tabs.filter((t) => !t.tunnel).map((t): Item => ({ group: "Open tabs", title: label(t, true).name, note: t.remote ? t.heading : t.away ? `ssh ${t.away}` : t.cwd, end: `Tab ${tabOf(t) + 1}`, run: () => app.select(t) })),
        ...recent.map((r): Item => ({ group: "Recent commands", title: r.command.replace(/\n/g, " ⏎ "), mono: true, end: r.host || r.cwd,
          run: () => app.current?.insert(r.command) })),
      ]);

  const found = $derived.by(() => {
    const q = text.trim().toLowerCase();
    const hits = q ? all.filter((i) => i.title.toLowerCase().includes(q) || (i.group === "Connections" && i.end?.toLowerCase().includes(q))) : all;
    const seen: Record<string, number> = {};
    const some = hits.filter((i) => (seen[i.group] = (seen[i.group] ?? 0) + 1) <= (i.group === "Recent commands" ? 8 : 50));
    const host = text.trim();
    if (!palette && !some.length && /^[^\s\-][^\s]*$/.test(host)) return [{ group: "", title: `Connect with ssh ${host}`, note: "in a new tab", end: "↵", run: () => void app.open({ kind: "host", host }) } as Item];
    return some;
  });
  const none = $derived(!!text.trim() && (!found.length || found[0].group === ""));
  $effect(() => { text; at = 0; });
  $effect(() => { list.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); });

  function choose(i: Item | undefined, fresh = false) {
    if (!i || i.off) return;
    app.overlay = "";
    app.current?.focus();
    i.run(fresh);
  }
  function onkeydown(e: KeyboardEvent) {
    e.stopPropagation();
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && !e.metaKey) { e.preventDefault(); if (found.length) at = (at + step + found.length) % found.length; }
    else if (e.key === "Enter") { e.preventDefault(); choose(found[at], e.metaKey); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Tab") e.preventDefault();
  }
  function parts(title: string) {
    const q = text.trim(), i = q ? title.toLowerCase().indexOf(q.toLowerCase()) : -1;
    return i < 0 ? [title, "", ""] : [title.slice(0, i), title.slice(i, i + q.length), title.slice(i + q.length)];
  }
</script>

<div class="veil" role="presentation" {@attach arrive} onpointerdown={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="box" role="dialog" aria-modal="true" aria-label={palette ? "Command palette" : "Quick open"} tabindex="-1" {onkeydown}>
    <input bind:this={input} bind:value={text} role="combobox" aria-expanded="true" aria-controls="found" aria-activedescendant={`found-${at}`} placeholder={palette ? "Run a command" : "Open a connection, tab or recent command"} spellcheck="false" autocomplete="off" />
    <div id="found" role="listbox" bind:this={list}>
      {#if app.problem && !palette}<div class="none"><div class="bad">Your connections couldn't be read</div><div class="ui">{app.problem}</div></div>{/if}
      {#if none}<div class="none"><div>Nothing matches “{text.trim()}”</div>
        {#if !palette}<div class="ui">Searched {plural(app.connections.length, "connection")}, {plural(app.tabs.length, "open tab")} and {plural(recent.length, "recent command")}.</div>{/if}</div>{/if}
      {#each found as i, n (n)}
        {@const [a, b, c] = parts(i.title)}
        {#if i.group && i.group !== found[n - 1]?.group}<div class="ui group" role="presentation">{i.group}</div>{/if}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div id={`found-${n}`} data-i={n} class="item" class:off={i.off} role="option" tabindex="-1" aria-selected={n === at} aria-disabled={i.off} onpointermove={() => (at = n)} onclick={(e) => choose(i, e.metaKey)}>
          <span class="title" class:mono={i.mono}>{a}<mark>{b}</mark>{c}</span>{#if i.note}<span class="ui">{i.note}</span>{/if}<span class="ui end">{i.end ?? ""}</span>
        </div>
      {/each}
    </div>
    <div class="ui foot"><span>↑↓ to move</span><span>↵ {palette ? "run" : "open"}</span>{#if !palette}<span>⌘↵ open in new tab</span>{/if}<span class="end">Esc to close</span></div>
  </div>
</div>

<style>
  .veil { position: fixed; inset: 0; z-index: 10; display: flex; justify-content: center; align-items: flex-start; padding: 72px 24px 24px; }
  .box { width: 680px; max-width: 100%; max-height: 100%; background: var(--l2); border-radius: 8px; box-shadow: 0 16px 48px var(--shadow); display: flex; flex-direction: column; }
  input { all: unset; padding: 14px 16px; font-size: calc(15px * var(--k)); line-height: calc(22px * var(--k)); color: var(--text); border-bottom: 1px solid var(--line); user-select: text; -webkit-user-select: text; caret-color: var(--accent); }
  [role="listbox"] { padding: 8px; display: flex; flex-direction: column; gap: 4px; overflow-y: auto; min-height: 0; }
  .group { padding: 8px 8px 4px; }
  .item { position: relative; border-radius: 4px; padding: 6px 12px 6px 16px; display: flex; gap: 10px; align-items: baseline; color: var(--text); white-space: nowrap; }
  .item[aria-selected="true"] { background: var(--l1); }
  .item[aria-selected="true"]::before { content: "›"; position: absolute; left: 4px; color: var(--accent); font-weight: 500; }
  .item.off .title { color: var(--muted); }
  .title { overflow: hidden; text-overflow: ellipsis; }
  .mono { font-family: var(--mono); }
  mark { background: none; color: inherit; font-weight: 500; text-decoration: underline; text-underline-offset: 3px; }
  .end { margin-left: auto; }
  .none { padding: 16px 16px 8px; color: var(--text); }
  .bad { color: var(--err); }
  .foot { display: flex; gap: 16px; padding: 10px 16px; border-top: 1px solid var(--line); }
</style>
