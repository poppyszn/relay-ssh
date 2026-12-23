<script lang="ts">
  import { onMount, untrack } from "svelte";
  import Mark from "../agent/Mark.svelte";
  import { actions, app } from "../app.svelte";
  import { moment, nth, weekdays, type Plan } from "../backup";
  import { ask } from "../control";
  import { plural } from "../format";
  import { pressed, reserved } from "../keys";
  import { enter, fade, sheet, still } from "../motion";
  import { change, fonts, helpers, settings, within } from "../settings.svelte";
  import { holder, keysOf, setKeys, usual } from "../shortcuts.svelte";
  import { agents } from "../agent/agents";
  import { here, look, usable } from "../assist/found.svelte";
  import ModelPick from "../assist/ModelPick.svelte";
  import { vault, words } from "../vault.svelte";
  import { names, type ViewKind } from "../views/detect";
  import { frames } from "../reid/frames";

  const pages = ["Appearance", "Terminal", "Views", "Connections", "Vault", "Assistant", "Backups", "Shortcuts", "About"];
  interface About { version: string; commit: string; shell: string; shells: string[] }
  let about: About | undefined = $state(), plan: Plan | undefined = $state(), problem = $state("");
  let body: HTMLElement, tabs: HTMLElement;
  void ask<About>("about").then((a) => { about = a; });
  void vault.load();
  $effect(() => { if (app.settings === "Assistant" && untrack(() => !here.agents)) void look(false); });
  const heard = (p: Promise<Plan>) => p.then((got) => { plan = got; problem = ""; }, (e) => { problem = words(e); });
  $effect(() => { if (!app.planning) void heard(ask<Plan>("schedule", {})); });
  const plans = (more: Partial<Plan>) => heard(ask<Plan>("schedule-set", { ...plan!, ...more }));
  // Another page comes from the side its name is on.
  let was = -1;
  const turn = (el: HTMLElement) => untrack(() => { const at = pages.indexOf(app.settings); if (was >= 0 && at !== was) enter(el, at > was ? 20 : -20); was = at; });
  onMount(() => { tabs.querySelector<HTMLElement>("[aria-selected=true]")?.focus(); return () => stop(); });
  $effect(() => { void app.settings; body.scrollTop = 0; stop(); });

  // Live preview for Reid in Appearance settings: gentle blink, waves on hover.
  let previewHover = $state(false), previewFrame = $state(0);
  $effect(() => {
    if (app.settings !== "Appearance" || still()) { previewFrame = 0; return; }
    const seq = previewHover ? [1, 2, 3, 4, 5, 6, 5] : [0, 1, 0, 2, 3, 0, 4, 0, 8, 0];
    const ms = previewHover ? [150, 150, 150, 150, 1600, 120, 1800] : [2000, 1200, 1000, 60, 120, 2200, 1000, 1600, 420, 1800];
    let i = 0, t = 0;
    const step = () => { previewFrame = seq[i]; t = window.setTimeout(() => { i = (i + 1) % seq.length; step(); }, ms[i]); };
    step();
    return () => clearTimeout(t);
  });

  const set = change; // saved as they are changed
  function number(e: Event, key: "scale" | "line" | "lines" | "viewMax" | "retries" | "lockAfter", low: number, high: number, per = 1) {
    const i = e.currentTarget as HTMLInputElement, n = within(i.value, low, high, settings[key] * per) / per;
    set(key, key === "lines" || key === "retries" || key === "lockAfter" ? Math.round(n) : n);
    i.value = shown(key, per);
  }
  const shown = (key: "scale" | "line" | "lines" | "viewMax" | "retries" | "lockAfter", per = 1) => (Math.round(settings[key] * per * 100) / 100).toLocaleString("en-GB");

  // --- shortcuts ---
  let text = $state(""), recording = $state(""), refused = $state("");
  const rows = $derived(actions.filter((a) => a.id in usual && a.id !== "settings" && `${a.title} ${keysOf(a.id)}`.toLowerCase().includes(text.trim().toLowerCase())));
  const title = (id: string) => actions.find((a) => a.id === id)?.title ?? id;
  function stop() { recording = refused = ""; app.recording = undefined; }
  function record(id: string) {
    recording = id; refused = "";
    app.recording = (other) => take(/^tab-\d$/.test(other) ? `⌘${other[4]}` : other === "quit" ? "⌘Q" : keysOf(other));
  }
  function take(keys: string) {
    const other = holder(keys), theirs = reserved(keys);
    if (!keys) return;
    if (other === recording) return stop();
    if (theirs || other) { refused = `${keys} is already used by ${theirs ?? title(other!)}.`; return; }
    setKeys(recording, keys);
    stop();
  }
  function reset(id: string) {
    const other = holder(usual[id]);
    if (other && other !== id) { recording = ""; refused = `${usual[id]} is used by ${title(other)} now. Change that one first.`; return; }
    setKeys(id, usual[id]); stop();
  }
  function recordKey(e: KeyboardEvent) {
    if (!recording) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === "Escape") return stop();
    if (e.key === "Backspace" && !e.metaKey) { set("keys", { ...settings.keys, [recording]: "" }); return stop(); }
    const keys = pressed(e);
    if (keys === undefined) refused = "That can't be a shortcut: it needs ⌘, without Control.";
    else take(keys);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); app.dismiss(); }
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], at = pages.indexOf(app.settings);
    if (step && (e.target as Element).matches("[role=tab]")) { app.settings = pages[(at + step + pages.length) % pages.length]; requestAnimationFrame(() => tabs.querySelector<HTMLElement>("[aria-selected=true]")?.focus()); }
    e.stopPropagation();
  }
</script>

<svelte:window onkeydowncapture={recordKey} />

{#snippet choice(key: "theme" | "motion" | "contrast" | "views" | "remote" | "bell" | "optionIsMeta" | "readAsk" | "agy" | "agent", options: [any, string][])}
  <div class="pick" role="radiogroup">{#each options as [value, label] (label)}<label><input type="radio" name={key} checked={settings[key] === value} onchange={() => set(key, value as never)} />{label}</label>{/each}</div>
{/snippet}
{#snippet tick(on: boolean, label: string, change: (on: boolean) => void)}
  <label><input type="checkbox" checked={on} onchange={(e) => change(e.currentTarget.checked)} />{label}</label>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="settings" aria-label="Settings" {onkeydown} {@attach sheet}>
  <div class="tabs" role="tablist" bind:this={tabs}>
    {#each pages as p (p)}<button role="tab" aria-selected={app.settings === p} tabindex={app.settings === p ? 0 : -1} onclick={() => (app.settings = p)}>{p}</button>{/each}
    <button class="close" onclick={() => app.dismiss()}>Done <kbd>Esc</kbd></button>
  </div>
  <div class="body" bind:this={body}>
    {#key app.settings}<div class="sheet" role="tabpanel" aria-label={app.settings} {@attach turn}>
      {#if app.settings === "Appearance"}
        <div class="row"><h3>Theme</h3><div>{@render choice("theme", [["system", "Match the system"], ["dark", "Dark"], ["light", "Light"]])}</div></div>
        <div class="row"><h3>Terminal font</h3><div>
          <select value={settings.font} aria-label="Terminal font" onchange={(e) => set("font", e.currentTarget.value)}><option value="">Geist Mono</option>{#each fonts() as f (f)}<option value={f}>{f}</option>{/each}</select>
          <small>Commands and output use this font. The interface uses Geist.</small></div></div>
        <div class="row"><h3>Text size</h3><div><div class="line"><input class="n" value={shown("scale", 13)} aria-label="Text size" onchange={(e) => number(e, "scale", 10.4, 26, 13)} /><span>pt, for the whole window. {keysOf("zoom-in")} and {keysOf("zoom-out")} change it too</span></div></div></div>
        <div class="row"><h3>Line height</h3><div><div class="line"><input class="n" value={shown("line")} aria-label="Line height" onchange={(e) => number(e, "line", 1.2, 2)} /><span>for commands and output</span></div></div></div>
        <div class="row"><h3>Motion</h3><div>{@render choice("motion", [["system", "Match the system"], ["reduced", "Reduced"]])}<small>Reduced shows panels, menus and pages at once, without moving them.</small></div></div>
        <div class="row"><h3>Contrast</h3><div>{@render choice("contrast", [[false, "Standard"], [true, "More contrast"]])}<small>More contrast makes quiet text and lines stand out in both themes.</small></div></div>
        <div class="row"><h3>Reid</h3><div class="reid">
          <svg class="me" viewBox="2 6 22 22" width="64" height="64" aria-hidden="true" onmouseenter={() => (previewHover = true)} onmouseleave={() => (previewHover = false)}>{@html previewHover ? frames.hover[previewFrame] ?? frames.hover[0] : frames.rest[previewFrame] ?? frames.rest[0]}</svg>
          <div>{@render tick(settings.reid, "A little companion in a bar at the bottom of the window", (on) => set("reid", on))}
          {#if settings.reid}<div class="pick">{@render tick(settings.reidSay, "Show messages", (on) => set("reidSay", on))}{@render tick(settings.reidQuote, "Show a quote in the morning", (on) => set("reidQuote", on))}{@render tick(settings.reidIdle, "Idle scenes", (on) => set("reidIdle", on))}{@render tick(settings.reidStatus, "Show connections on the right", (on) => set("reidStatus", on))}</div>{/if}
          {@render tick(settings.menuBar, "Show him in the Mac's menu bar, with what is running", (on) => set("menuBar", on))}
          <small>He reacts to what happens in your tabs. Click him to open the assistant.</small></div></div></div>
      {:else if app.settings === "Terminal"}
        <div class="row"><h3>Shell</h3><div>
          <select value={settings.shell} aria-label="Shell" onchange={(e) => set("shell", e.currentTarget.value)}><option value="">{about?.shell ?? ""} (login shell)</option>{#each (about?.shells ?? []).filter((s) => s !== about?.shell) as s (s)}<option value={s}>{s}</option>{/each}</select>
          <small>From the next tab. Blocks and views work in zsh and bash; other shells open as a plain terminal.</small></div></div>
        <div class="row"><h3>When Relay opens</h3><div>{@render tick(settings.tabsBack, "Open the tabs from last time", (on) => set("tabsBack", on))}<small>At the same folder. Servers wait for you to connect, and commands aren't run again. What was left running always comes back.</small></div></div>
        <div class="row"><h3>Keep my prompt</h3><div>{@render tick(settings.keepPrompt, "Show my shell's own prompt before each command", (on) => set("keepPrompt", on))}<small>From the next tab. Relay's caption line stays above it.</small></div></div>
        <div class="row"><h3>Suggestions</h3><div>{@render tick(settings.suggest, "Suggest earlier commands while I type", (on) => set("suggest", on))}<small>In grey after the cursor: → takes it, ⌥→ takes one word. They come from this window and the shell's history. Each server has its own, kept only until Relay quits. With zsh-autosuggestions, yours are used instead.</small></div></div>
        <div class="row"><h3>Scrollback</h3><div><div class="line"><input class="n wide" value={shown("lines")} aria-label="Scrollback" onchange={(e) => number(e, "lines", 5000, 1_000_000)} /><span>lines per tab</span></div><small>Older lines are dropped and the session says how many. 80,000 lines take about 430 MB of memory.</small></div></div>
        <div class="row"><h3>Option key</h3><div>{@render choice("optionIsMeta", [[false, "Types special characters, as elsewhere on a Mac"], [true, "Acts as Meta in the shell"]])}</div></div>
        <div class="row"><h3>Paste</h3><div>{@render tick(settings.askPaste, "Ask before pasting more than one line", (on) => set("askPaste", on))}<small>Only where the lines could run straight away. zsh and other modern shells wait for Return, so there Relay doesn't ask.</small></div></div>
        <div class="row"><h3>Bell</h3><div>{@render choice("bell", [["flash", "Flash the tab"], ["sound", "Flash the tab and play a sound"], ["off", "Off"]])}</div></div>
        <div class="row"><h3>Notifications</h3><div>
          {@render tick(settings.notify, "Tell me when a long command finishes or fails in another tab", (on) => set("notify", on))}
          {#if settings.notify}{@render tick(settings.notifySound, "Play a sound", (on) => set("notifySound", on))}{/if}
          <small>Shows a card in the corner without taking the keyboard, or a macOS notification while you are in another app. Click it to open the tab.</small>
        </div></div>
      {:else if app.settings === "Views"}
        <div class="row"><h3>Show a view</h3><div>{@render choice("views", [["auto", "Automatically when Relay is sure, otherwise offer it"], ["offer", "Only offer it"], ["never", "Never; always show original text"]])}<small>For output from now on. {keysOf("view")} always switches between a view and the original.</small></div></div>
        <div class="row"><h3>Kinds</h3><div class="pick">{#each Object.keys(names).filter((k) => k !== "agent") as k (k)}{@render tick(!settings.hidden[k], { table: "Tables", log: "Logs" }[k] ?? names[k as ViewKind], (on) => set("hidden", { ...settings.hidden, [k]: !on }))}{/each}</div></div>
        <div class="row"><h3>Format by itself</h3><div><div class="line"><span>up to</span><input class="n" value={shown("viewMax")} aria-label="Largest output formatted by itself, in MB" onchange={(e) => number(e, "viewMax", 1, 100)} /><span>MB. Larger output stays original text until you ask</span></div></div></div>
        <div class="row"><h3>Always original</h3><div>
          {#each Object.keys(settings.original).filter((p) => settings.original[p]) as p (p)}
            <div class="line"><code>{p}</code><button class="link" onclick={() => set("original", Object.fromEntries(Object.entries(settings.original).filter(([k]) => k !== p)))}>Remove</button></div>
          {:else}<span>None</span>{/each}
          <small>Added from the view menu of a command.</small></div></div>
      {:else if app.settings === "Connections"}
        <div class="row"><h3>Blocks on other machines</h3><div>{@render choice("remote", [["ask", "Ask each time"], ["always", "Always turn on"], ["never", "Never"]])}<small>Relay types one line into the session there. What you chose for one connection or host comes first.</small>
          {#each Object.keys(settings.blocks).filter((h) => settings.blocks[h]) as h (h)}
            <div class="line"><span>Always on for <code>{app.connections.find((c) => c.id === h)?.name ?? h}</code></span><button class="link" onclick={() => set("blocks", Object.fromEntries(Object.entries(settings.blocks).filter(([k]) => k !== h)))}>Remove</button></div>
          {/each}</div></div>
        <div class="row"><h3>When a connection drops</h3><div>{@render tick(settings.retries > 0, "Reconnect automatically", (on) => set("retries", on ? 5 : 0))}
          {#if settings.retries}<div class="line"><input class="n" value={shown("retries")} aria-label="Attempts" onchange={(e) => number(e, "retries", 1, 50)} /><span>attempts, waiting longer each time</span></div>{/if}
          <small>Only where signing in needs nothing typed.</small></div></div>
      {:else if app.settings === "Vault"}
        <div class="row"><h3>Lock the vault</h3><div>{@render tick(settings.lockAfter > 0, "When it hasn't been used for a while", (on) => set("lockAfter", on ? 15 : 0))}
          {#if settings.lockAfter}<div class="line"><input class="n" value={shown("lockAfter")} aria-label="Minutes" onchange={(e) => number(e, "lockAfter", 1, 1440)} /><span>minutes after its last use</span></div>{/if}
          {@render tick(!settings.stayOpen, "When the Mac sleeps or the screen locks", (on) => set("stayOpen", !on))}</div></div>
        <div class="row"><h3>At prompts</h3><div>{@render tick(settings.offerFill, "Offer entries at password prompts", (on) => set("offerFill", on))}{@render tick(settings.offerSave, "Offer to save passwords that worked, where Relay can check the prompt", (on) => set("offerSave", on))}
          {#each Object.keys(settings.neverSave) as k (k)}<div class="line"><span>Never offers to save for <code>{k}</code></span><button class="link" onclick={() => set("neverSave", Object.fromEntries(Object.entries(settings.neverSave).filter(([x]) => x !== k)))}>Remove</button></div>{/each}</div></div>
        {#if vault.state.exists}
          <div class="row"><h3>Master password</h3><div><div class="line"><button class="b" disabled={!vault.state.unlocked} onclick={() => { app.do("vault"); vault.changing = true; }}>Change master password…</button></div>{#if !vault.state.unlocked}<small>Unlock the vault first.</small>{/if}</div></div>
          <div class="row"><h3>Reset</h3><div><div class="line"><button class="b bad" onclick={() => (vault.resetting = true)}>Reset the vault…</button></div><small>Deletes every entry on this Mac. It can't be undone.</small></div></div>
        {:else}
          <div class="row"><h3>Vault</h3><div><div class="line"><button class="b" onclick={() => app.do("vault")}>Create a vault…</button></div><small>There isn't one on this Mac yet.</small></div></div>
        {/if}
      {:else if app.settings === "Assistant"}
        <div class="row"><h3>Agents</h3><div>
          {#each helpers as h (h)}{@const a = here.agents?.[h]}{@const name = agents[h].name}
            <div class="agent"><div class="line"><span class="on"><Mark of={h} />{name}</span>
              {#if !here.agents}<span>Looking…</span>{:else if a}<code class="dir">{a.path}</code>{:else}<span>Not found by your shell</span>{/if}
              {#if settings.connected[h]}<button class="b" aria-label={`Disconnect ${name}`} onclick={() => app.disconnect(h)}>Disconnect</button>{:else if usable(h)}<button class="b" aria-label={`Connect ${name}`} onclick={() => app.enlist(h)}>Connect</button>{/if}</div>
            {#if a?.old}<small>Version {a.old} can't be kept to Relay's tools. Run <code>{agents[h].runs} update</code> first.</small>{/if}
            {#if settings.connected[h]}<ModelPick of={h} whose={name} />{/if}</div>
          {/each}
          <div class="line"><button class="b" disabled={!here.agents} onclick={() => void look(true)}>Check again</button></div>
          <small>The sidebar's assistant. Relay runs the one you already have, with your own sign-in and plan, and its shell and file tools off: it only has Relay's. Disconnecting ends its conversations in Relay, and you stay signed in to it. Smaller models answer faster and use less of your plan.</small></div></div>
        {#if helpers.filter((h) => settings.connected[h]).length > 1}<div class="row"><h3>New conversations with</h3><div>{@render choice("agent", helpers.map((h) => [h, agents[h].name]))}<small>You can switch in the sidebar too, beside the agent's name.</small></div></div>{/if}
        <div class="row"><h3>Shared by default</h3><div>
          {@render tick(settings.share.host, "Host and directory", (on) => set("share", { ...settings.share, host: on }))}
          {@render tick(settings.share.last, "The last command and its output", (on) => set("share", { ...settings.share, last: on }))}
          {@render tick(settings.share.earlier, "Earlier commands in the tab", (on) => set("share", { ...settings.share, earlier: on }))}
          <small>You can review and change this before each message. Environment variables, vault entries and typed passwords are never sent.</small></div></div>
        <div class="row"><h3>Read-only commands on this Mac</h3><div>{@render choice("readAsk", [[false, "Run without asking"], [true, "Ask first"]])}<small>Commands on other machines, that change something, may read secrets, or aren't recognised always ask. A connection's own form can allow read-only commands there.</small></div></div>
        <div class="row"><h3>Claude Code in a tab</h3><div>{@render tick(!settings.hidden.agent, "Show it as a conversation", (on) => set("hidden", { ...settings.hidden, agent: !on }))}<small>From the next tab. {keysOf("view")} always shows its own screen.</small></div></div>
        <div class="row"><h3>Antigravity in a tab</h3><div>{@render choice("agy", [["", "Ask the next time"], ["relay", "Show it as a conversation"], ["own", "Use its own screen"]])}<small>When you run <code>agy</code> by itself. The conversation has no original screen to switch to.</small></div></div>
      {:else if app.settings === "Backups"}
        {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
        {#if plan}
          {@const p = plan}
          {@const part = (name: string) => (on: boolean) => void plans({ skip: on ? p.skip.filter((x) => x !== name) : [...p.skip, name] })}
          <div class="row"><h3>What to back up</h3><div>
            {@render tick(!p.skip.includes("connections"), "Connections, with their settings and port forwards", part("connections"))}
            {@render tick(!p.skip.includes("keys"), "SSH keys Relay manages", part("keys"))}
            {@render tick(!p.skip.includes("vault"), "The vault, still locked with its master password", part("vault"))}
            {@render tick(!p.skip.includes("runbooks"), "Runbooks", part("runbooks"))}
            {@render tick(!p.skip.includes("settings"), "Settings and shortcuts", part("settings"))}
            <small>{p.skip.includes("keys") && !p.skip.includes("connections") ? "Without the keys, connections that use them won't sign in on another Mac until you copy the keys yourself." : "Keys that stay in their own files are never included. A backup made by hand starts with the same choice."}</small></div></div>
          <div class="row"><h3>Schedule</h3><div>
            {@render tick(p.on, "Back up automatically", (on) => { if (on) app.planning = p; else void heard(ask<Plan>("schedule-off", {})); })}
            {#if p.on}<div class="line" {@attach fade}>
              <select class="s" value={p.every} aria-label="How often" onchange={(e) => void plans({ every: e.currentTarget.value as Plan["every"], day: 1 })}><option value="day">Every day</option><option value="week">Every week</option><option value="month">Every month</option></select>
              {#if p.every === "week"}<span>on</span><select class="s" value={p.day} aria-label="Day of the week" onchange={(e) => void plans({ day: +e.currentTarget.value })}>{#each [1, 2, 3, 4, 5, 6, 0] as d (d)}<option value={d}>{weekdays[d]}</option>{/each}</select>
              {:else if p.every === "month"}<span>on</span><select class="s" value={p.day} aria-label="Day of the month" onchange={(e) => void plans({ day: +e.currentTarget.value })}>{#each { length: 28 }, d (d)}<option value={d + 1}>{nth(d + 1)}</option>{/each}</select>{/if}
              <span>at</span><input class="n time" type="time" value={p.at} aria-label="Time" onchange={(e) => { if (e.currentTarget.value) void plans({ at: e.currentTarget.value }); else e.currentTarget.value = p.at; }} />
            </div>
            <small>Next one {moment(p.next)}{p.last ? ` · last one ${moment(p.last)}` : ""}. If Relay is closed then, it makes the backup when you next open it.</small>
            {:else}<small>Every day, week or month while Relay is open. You choose the time once it is on.</small>{/if}</div></div>
          {#if p.on}<div class="row" {@attach fade}><h3>Keep</h3><div>
            <select value={p.keep} aria-label="How many to keep" onchange={(e) => void plans({ keep: +e.currentTarget.value })}><option value={0}>All of them</option>{#each [...new Set([5, 10, 30, ...(p.keep ? [p.keep] : [])])].sort((a, b) => a - b) as n (n)}<option value={n}>The last {n}</option>{/each}</select>
            <small>{p.keep ? "Older ones are deleted after the next backup. Only the ones this schedule made are, never yours." : "Relay never deletes a backup."}</small></div></div>{/if}
          <div class="row"><h3>Folder</h3><div><div class="line"><code class="dir">{p.dir}</code><button class="b" onclick={() => void heard(ask<Plan>("schedule-dir", {}))}>Choose…</button></div><small>For automatic backups. A synced folder such as iCloud Drive also keeps them off this Mac.</small></div></div>
          {#if p.on}<div class="row" {@attach fade}><h3>Passphrase</h3><div><div class="line"><button class="b" onclick={() => (app.planning = p)}>Change passphrase…</button></div><small>It isn't kept on this Mac. You need it only to restore.</small></div></div>{/if}
        {/if}
        <div class="row"><h3>By hand</h3><div><div class="line"><button class="b" onclick={() => app.do("backup")}>Back up now…</button><button class="b" onclick={() => app.do("restore")}>Restore…</button></div></div></div>
      {:else if app.settings === "Shortcuts"}
        <div class="line find"><input bind:value={text} aria-label="Search shortcuts" placeholder="Search shortcuts" spellcheck="false" autocomplete="off" /><button class="b" disabled={!Object.keys(settings.keys).length} onclick={() => { set("keys", {}); stop(); }}>Reset all</button></div>
        <p class="ui" role="status">{#if refused}<span class="bad">{refused}</span> {/if}{recording ? "Press the new shortcut. Esc keeps the old one, ⌫ leaves it without." : "Click a shortcut to change it. Control keys stay with your shell."}</p>
        <div class="cols">
          {#each [...new Set(rows.map((r) => r.group))] as g (g)}
            <section><div class="ui">{g}</div>
              {#each rows.filter((r) => r.group === g) as r (r.id)}
                <div class="key"><span>{r.title}</span>
                  {#if r.id in settings.keys}<button class="link" onclick={() => reset(r.id)}>Reset</button>{/if}
                  <button class="keys" class:on={recording === r.id} aria-label={`Change the shortcut for ${r.title}, now ${keysOf(r.id) || "none"}`} onclick={() => record(r.id)}>{recording === r.id ? "Press new shortcut…" : keysOf(r.id) || "None"}</button></div>
              {/each}</section>
          {:else}<p>Nothing matches “{text.trim()}”</p>{/each}
        </div>
      {:else}
        <div class="row"><h3>Version</h3><div><span>Relay {about?.version}{about?.commit ? ` (${about.commit})` : ""}</span><small>Relay doesn't update itself yet. Build the newest one to get changes.</small></div></div>
        <div class="row"><h3>Your data</h3><div><span>{plural(app.connections.length, "connection")} in a file you can read and edit, and {vault.state.exists ? "a vault only your master password opens" : "no vault"}</span><small>Relay has no account and sends nothing anywhere. Your own tools make the connections.</small></div></div>
        <div class="row"><h3>Licence</h3><div><span>MIT</span><small>The Geist fonts come under the SIL Open Font License.</small></div></div>
      {/if}
    </div>{/key}
    <footer>
      <svg viewBox="0 0 80 96" aria-hidden="true"><path d="M0 0h40v8h-40z" /><path d="M0 96V40Q0 24 16 24H80V40H16V96z" /></svg>
      <span>Relay</span><span class="v">{about ? about.version : ""}</span>
    </footer>
  </div>
</section>

<style>
  .settings { position: absolute; inset: 0; z-index: 6; background: var(--bg); display: flex; flex-direction: column; }
  .tabs { flex: none; position: relative; display: flex; justify-content: center; flex-wrap: wrap; gap: 4px 20px; padding: 8px 100px 14px; border-bottom: 1px solid var(--line); }
  .tabs button { color: var(--muted); } .tabs button:hover { color: var(--text); }
  .tabs [aria-selected="true"] { color: var(--text); font-weight: 500; }
  .close { position: absolute; right: 24px; top: 8px; }
  .body { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
  .sheet { width: 100%; max-width: 820px; margin: 0 auto; padding: 28px 32px; display: flex; flex-direction: column; gap: 26px; color: var(--text); }
  .row { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 20px; margin: 0; }
  .row > div { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  h3 { margin: 0; font: inherit; color: var(--text); }
  small { font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); color: var(--muted); }
  label { display: flex; align-items: center; gap: 8px; } input[type="radio"] { accent-color: var(--accent); margin: 0; width: 14px; height: 14px; flex: none; }
  .pick { display: flex; flex-direction: column; gap: 8px; }
  .reid { display: flex; gap: 20px; align-items: flex-start; }
  .reid .me { flex: none; }
  .reid .pick { margin: 10px 0 0 22px; }
  .line { display: flex; align-items: center; gap: 8px; } .line > span { color: var(--muted); } .line > .on { color: var(--text); } .line > .bad { color: var(--err); }
  .n, .find input, select, .sheet :global(select) { all: unset; box-sizing: border-box; background: var(--l1); border-radius: 4px; padding: 5px 10px; color: var(--text); user-select: text; -webkit-user-select: text; }
  .n { width: 64px; text-align: right; font-family: var(--mono); } .n.wide { width: 96px; }
  .find input { flex: 1; } ::placeholder { color: var(--muted); }
  .n:focus, .find input:focus, select:focus, .sheet :global(select:focus) { outline: 1px solid var(--accent); }
  select, .sheet :global(select) { width: 280px; max-width: 100%; padding-right: 26px; background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(-45deg, transparent 50%, var(--muted) 50%); background-size: 4px 4px; background-position: right 14px center, right 10px center; background-repeat: no-repeat; }
  .sheet .s { width: auto; } .agent { display: flex; flex-direction: column; gap: 8px; padding-bottom: 16px; } .agent .on { flex: none; } .agent .b { margin-left: auto; flex: none; } .time { width: auto; text-align: left; } .dir { overflow-wrap: anywhere; min-width: 0; }
  .link { color: var(--muted); font-size: calc(12px * var(--k)); } .link:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
  .bad { color: var(--err); } .b.bad { border-color: var(--err); } button:disabled { opacity: 0.5; }
  p { margin: 0; }
  .cols { columns: 2; column-gap: 40px; } .cols section { margin-bottom: 20px; }
  .key { display: flex; align-items: center; gap: 10px; padding: 5px 0; border-bottom: 1px solid var(--line); break-inside: avoid; } .key > span { flex: 1; min-width: 0; }
  .keys { padding: 1px 6px; margin-right: -6px; border-radius: 4px; white-space: nowrap; } .keys:hover { background: var(--l2); } .keys.on { outline: 2px solid var(--accent); outline-offset: 0; }
  /* The brand, quiet, at the foot of every page. */
  footer { margin-top: auto; padding: 24px 0 28px; display: flex; justify-content: center; align-items: center; gap: 10px; color: var(--muted); opacity: 0.6; font-weight: 500; }
  footer svg { height: 18px; fill: currentColor; } footer .v { font-weight: 400; font-size: calc(12px * var(--k)); }
  @media (max-width: 720px) { .row { grid-template-columns: 1fr; gap: 8px; } .cols { columns: 1; } .tabs { padding: 8px 24px 40px; } .close { top: auto; bottom: 12px; } }
</style>
