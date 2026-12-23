<script lang="ts">
  import { app, label } from "../app.svelte";
  import { dialog as arrive } from "../motion";
  import { plural } from "../format";
  import { agents, type AgentId } from "../agent/agents";
  import Mark from "../agent/Mark.svelte";
  import { choices, diff, refuse, replies, short, tell } from "../agent/talk";
  import type { Session } from "../session/session.svelte";

  interface Action { label: string; primary?: boolean; danger?: boolean; run: () => void }
  interface Row {
    key: string; tab: Session; tabName: string; kind: "conversation" | "assistant";
    who: string; agent: AgentId; status: "working" | "waiting" | "ready" | "finished";
    detail: string; command?: string; note?: string;
    files: { name: string; plus: number; minus: number }[];
    did: string[];
    reason?: string; actions: Action[];
    open: () => void;
  }

  const statusWord = { working: "Working", waiting: "Waiting", ready: "Ready", finished: "Finished" };

  function fromTalk(s: Session): Row | undefined {
    const t = s.talk;
    if (!t) return undefined;
    const cwd = t.cwd || s.cwd, tabName = label(s, s.id === app.active).name, who = agents[t.agent].name;
    const files = new Map<string, { plus: number; minus: number }>();
    for (const i of t.items) {
      if (i.kind !== "tool" || !/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(i.name) || !/^(done|failed|denied)$/.test(i.state)) continue;
      const path = short(String(i.input?.file_path ?? i.input?.notebook_path ?? i.input?.path ?? tell(i, cwd).what), cwd);
      if (!path) continue;
      const lines = i.state === "done" ? diff(i) : [];
      const seen = files.get(path) ?? { plus: 0, minus: 0 };
      seen.plus += lines.filter((l) => l[0] === "+").length;
      seen.minus += lines.filter((l) => l[0] === "-").length;
      files.set(path, seen);
    }
    let detail = t.elsewhere || (t.thought ? `Thinking about ${t.thought}` : "");
    if (!detail) {
      const active = [...t.items].reverse().find((i) => i.kind === "tool" && (i.state === "running" || i.state === "asked"));
      if (active && active.kind === "tool") { const x = tell(active, cwd); detail = `${x.did} ${x.what}`.trim(); }
    }
    if (!detail) {
      const last = [...t.items].reverse().find((i) => i.kind === "reply");
      if (last && last.kind === "reply") detail = last.text.trim().split("\n")[0]?.slice(0, 160) ?? "";
    }
    const ask = t.asks[0];
    let reason: string | undefined, command: string | undefined, actions: Action[] = [];
    if (ask) {
      const x = tell({ name: ask.name, input: ask.input, state: "asked", steps: 0 }, cwd);
      reason = `${who} wants to ${x.did.toLowerCase()} ${x.what}`.trim();
      if (ask.name === "Bash") command = String(ask.input?.command ?? "");
      else command = String(ask.input?.file_path ?? ask.input?.path ?? ask.input?.url ?? "");
      const qs = ask.name === "AskUserQuestion" ? (ask.input?.questions ?? []) as { question: string; options: { label: string; description?: string }[]; multiSelect?: boolean }[] : [];
      if (qs.length === 1 && !qs[0].multiSelect) {
        actions = qs[0].options.slice(0, 6).map((o, n) => ({ label: o.label, primary: n === 0, run: () => s.decide(ask.id, replies(ask, { [qs[0].question]: o.label })) }));
      } else if (ask.name === "AskUserQuestion") {
        actions = [{ label: "Answer in tab", primary: true, run: () => { app.dismiss(); app.select(s); s.focus(); } }];
      } else {
        for (const o of choices(ask, cwd)) {
          const extra = o.decision as { updatedPermissions?: unknown[] } | undefined;
          if (o.type === "reason") actions.push({ label: "No", danger: true, run: () => s.decide(ask.id, refuse("")) });
          else actions.push({ label: o.label, primary: actions.length === 0 && !extra?.updatedPermissions?.length, run: () => s.decide(ask.id, o.decision) });
        }
      }
    }
    const status: Row["status"] = ask || t.elsewhere ? "waiting" : t.state === "working" ? "working" : t.state === "ended" ? "finished" : "ready";
    return {
      key: `talk-${s.id}`, tab: s, tabName, kind: "conversation", who, agent: t.agent, status,
      detail: ask ? `Waiting for you · ${t.asks.length > 1 ? `${t.asks.length} questions` : "1 question"}` : detail || (t.state === "working" ? "Working" : "Waiting at its prompt"),
      command, reason, actions, files: [...files].map(([name, c]) => ({ name, ...c })), did: [],
      open: () => { app.dismiss(); app.select(s); s.focus(); },
    };
  }

  function fromAssistant(): Row | undefined {
    const c = app.sideChat;
    const s = c?.askTab ?? c?.runningTab ?? app.current;
    if (!c || !s || (!c.working && !c.ask && !c.items.length && !c.running)) return undefined;
    const who = `Assistant · ${agents[c.agent].name}`, tabName = label(s, s.id === app.active).name;
    let detail = "", reason: string | undefined, command: string | undefined, actions: Action[] = [];
    if (c.ask) {
      detail = "Waiting for your OK";
      reason = c.ask.why;
      command = c.ask.command;
      if (c.ask.strict) actions = [{ label: "Open to approve", primary: true, run: () => { app.dismiss(); app.select(s); app.do("assistant"); } }];
      else actions = [
        { label: c.ask.action, primary: true, run: () => c.ask!.answer({ yes: true, command: c.ask!.command }) },
        { label: c.ask.action === "Share" ? "Don't share" : "Reject", danger: true, run: () => c.ask!.answer({ yes: false }) },
      ];
    } else if (c.running) detail = `Running ${c.running.command}`;
    else if (c.working) detail = "Working";
    else {
      const last = [...c.items].reverse().find((i) => i.kind === "reply");
      if (last && last.kind === "reply") detail = last.text.trim().split("\n")[0]?.slice(0, 160) ?? "";
    }
    const did = c.items.filter((i) => i.kind === "did").map((i) => (i.kind === "did" ? i.title : "")).filter(Boolean).slice(-6);
    const status: Row["status"] = c.ask ? "waiting" : c.working || c.running ? "working" : "ready";
    return {
      key: `chat-${s.id}`, tab: s, tabName, kind: "assistant", who, agent: c.agent, status,
      detail: detail || "Ready", reason, command, actions, files: [], did,
      open: () => { app.dismiss(); app.select(s); s.focus(); },
    };
  }

  const rows = $derived.by(() => {
    const all = [...app.tabs.map((s) => fromTalk(s)).filter((x): x is Row => !!x), fromAssistant()].filter((x): x is Row => !!x);
    return all.sort((a, b) => (a.status === "waiting" ? 0 : a.status === "working" ? 1 : 2) - (b.status === "waiting" ? 0 : b.status === "working" ? 1 : 2));
  });
  const waiting = $derived(rows.filter((r) => r.status === "waiting").length);

  let box: HTMLElement;
  $effect(() => box.focus());
</script>

<div class="veil" role="presentation" {@attach arrive} onpointerdown={(e) => { if (e.target === e.currentTarget) app.dismiss(); }}>
  <div class="box" role="dialog" aria-modal="true" aria-label="Mission control" tabindex="-1" bind:this={box} onkeydown={(e) => { e.stopPropagation(); if (e.key === "Escape") app.dismiss(); }}>
    <div class="top">
      <h2>Mission control</h2>
      <span class="ui">{rows.length ? `${plural(rows.length, "agent")} across ${plural(new Set(rows.map((r) => r.tab.id)).size, "tab")}${waiting ? ` · ${waiting} waiting` : ""}` : "Every agent across your tabs"}</span>
      <button class="ui close" onclick={() => app.dismiss()}>Close <kbd>Esc</kbd></button>
    </div>
    {#if !rows.length}
      <div class="none"><b>No agents running</b><div class="ui">Run <code>claude</code> or <code>agy</code> in a tab, or ask the assistant, and they show up here: what they are doing, what they need, and what they changed.</div></div>
    {:else}
      <div class="rows" role="list">
        {#each rows as r (r.key)}
          <div class="row" role="listitem" class:wait={r.status === "waiting"}>
            <div class="who">
              <div class="name"><Mark of={r.agent} /><b>{r.who}</b></div>
              <div class="ui">{r.tabName}</div>
              <div class="status {r.status}" role="status">{statusWord[r.status]}</div>
            </div>
            <div class="what">
              {#if r.reason}<div class="reason">{r.reason}</div>{/if}
              {#if r.command}<pre><i>$</i> {r.command}</pre>{/if}
              {#if r.actions.length}
                <div class="row actions">{#each r.actions as a, n (n)}<button class="b" class:primary={a.primary} class:bad={a.danger} onclick={a.run}>{a.label}</button>{/each}</div>
              {:else}
                <div class="detail">{r.detail}</div>
              {/if}
              {#if r.did.length}<div class="did ui">{#each r.did as d, n (n)}<span>{d}</span>{/each}</div>{/if}
            </div>
            <div class="side">
              {#if r.files.length}
                <div class="ui">Changed</div>
                {#each r.files as f (f.name)}
                  <div class="file"><code>{f.name}</code><span class="plus">+{f.plus}</span><span class="minus">−{f.minus}</span></div>
                {/each}
              {/if}
              <button class="b open" onclick={r.open}>Open tab</button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
    {#if app.lately.length}
      <div class="lately">
        <h3 class="ui">Lately</h3>
        {#each app.lately as n (n.id)}{@const there = app.tabs.some((t) => t.id === n.tab)}
          <button disabled={!there} title={there ? "Open its tab" : "Its tab is closed"} onclick={() => { app.dismiss(); app.openNotice(n); }}>
            <span class="ui">{new Date(n.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span><span class:bad={n.bad}>{n.title}</span><code>{n.command}</code><span class="ui">{n.where}{n.detail ? ` · ${n.detail}` : ""}</span>
          </button>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .veil { position: fixed; inset: 0; z-index: 12; display: grid; place-items: center; padding: 24px; }
  .box { width: 860px; max-width: 100%; max-height: 100%; overflow-y: auto; background: var(--l2); border-radius: 8px; box-shadow: 0 16px 48px var(--shadow); padding: 22px 24px; outline: none; display: flex; flex-direction: column; gap: 16px; }
  .lately { display: flex; flex-direction: column; } .lately h3 { margin: 0 0 4px; font-weight: 500; }
  .lately button { display: grid; grid-template-columns: 40px 140px minmax(0, 1fr) auto; gap: 12px; align-items: baseline; padding: 4px 8px; margin: 0 -8px; border-radius: 4px; color: var(--text); }
  .lately button:not(:disabled):hover { background: var(--l1); } .lately button:disabled { color: var(--muted); } .lately .bad { color: var(--err); }
  .lately code { font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--mono); color: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .top { display: flex; align-items: baseline; gap: 12px; }
  .top h2 { margin: 0; font: 500 calc(14px * var(--k)) / calc(20px * var(--k)) var(--ui); color: var(--text); }
  .top .close { margin-left: auto; color: var(--text); }
  .rows { display: flex; flex-direction: column; gap: 0; }
  .row { display: grid; grid-template-columns: 160px minmax(0, 1fr) 190px; gap: 18px; padding: 14px 0; border-top: 1px solid var(--line); align-items: start; }
  .row:first-child { border-top: 0; padding-top: 0; }
  .row.wait .status { color: var(--warn); }
  .name { display: flex; align-items: center; gap: 4px; color: var(--text); }
  .who .ui { margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .status { margin-top: 8px; font: 500 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); }
  .status.working { color: var(--accent); }
  .status.ready, .status.finished { color: var(--muted); }
  .what { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .reason, .detail { color: var(--text); overflow-wrap: anywhere; }
  .detail { color: var(--body); font-size: calc(13px * var(--k)); line-height: calc(19px * var(--k)); }
  .what pre { margin: 0; max-height: 120px; overflow: auto; background: var(--bg); border-radius: 4px; padding: 6px 10px; font: 400 calc(12px * var(--k)) / calc(18px * var(--k)) var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  .what i { font-style: normal; color: var(--muted); }
  .actions { gap: 6px; }
  .row .b { padding: 4px 9px; font-weight: 400; }
  .row .b.bad { color: var(--err); border-color: var(--line); } .row .b.bad:hover { border-color: var(--err); }
  .did { display: flex; flex-direction: column; gap: 2px; } .did span { overflow-wrap: anywhere; }
  .side { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; min-width: 0; }
  .side .ui { margin-top: 4px; }
  .file { display: flex; gap: 6px; align-items: baseline; font: 400 calc(12px * var(--k)) / calc(18px * var(--k)) var(--mono); min-width: 0; max-width: 100%; }
  .file code { color: var(--body); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .plus { color: var(--ansi-2); } .minus { color: var(--err); }
  .open { margin-top: auto; }
  .none { display: flex; flex-direction: column; gap: 6px; color: var(--text); padding: 16px 0; }
  .none b { font-weight: 500; }
  .close:hover { text-decoration: underline; text-underline-offset: 3px; }
</style>
