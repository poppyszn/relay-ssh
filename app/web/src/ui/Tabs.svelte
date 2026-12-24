<script lang="ts">
  import Mark from "../agent/Mark.svelte";
  import { agentIn, app, label } from "../app.svelte";
  import { glide, menu, open, places } from "../motion";
  import type { Session } from "../session/session.svelte";
  import { keysOf } from "../shortcuts.svelte";
  let width = $state(1200), more = $state(false);
  const room = $derived(Math.max(1, Math.floor((width - 260) / 150)));
  // The first tabs stay put; the one in front takes the last place when it would be hidden.
  const shown = $derived.by(() => {
    if (app.strip.length <= room) return app.strip;
    const first = app.strip.slice(0, room), now = app.current;
    return now && !first.includes(now) ? [...first.slice(0, -1), now] : first;
  });
  let bar: HTMLElement | undefined, before = new Map<Element, number>();
  $effect.pre(() => { void shown; before = places(bar?.querySelectorAll(".tab, .add") ?? []); });
  $effect(() => { void shown; glide(before); before = new Map(); /* or it keeps a closed tab, and all its output */ });
  const rest = $derived(app.strip.filter((t) => !shown.includes(t)));
  const keys = (i: number) => (i < 8 ? `⌘${i + 1}` : i === app.strip.length - 1 ? "⌘9" : "");
</script>

<svelte:window onpointerdown={(e) => { if (!(e.target as Element).closest(".more")) more = false; }} />

<header bind:clientWidth={width}>
  <div role="tablist" bind:this={bar}>
    {#each shown as t (t.id)}
      {@const l = label(t, t.id === app.active)}
      <div class="tab" class:rang={t.bell} {@attach open}>
        <button role="tab" aria-selected={t.id === app.active} title={t.remote ? t.heading : t.cwd} onclick={() => app.select(t)} onauxclick={(e) => { if (e.button === 1) app.close(t); }}>
          {@render who(t)}<span class="name">{l.name}</span>{#if l.state}<span class:bad={l.bad} class:busy={/connecting/.test(l.state)}>· {l.state}</span>{/if}
        </button>
        <button class="icon x" aria-label={`Close ${l.name}`} title={`Close tab ${keysOf("close-tab")}`} onclick={() => app.close(t)}>{@render cross()}</button>
      </div>
    {/each}
    {#if rest.length}
      <div class="more">
        <button aria-haspopup="menu" aria-expanded={more} onclick={() => (more = !more)}><span class="name">+{rest.length} more <i class="chev" class:up={more}>▾</i></span></button>
        {#if more}
          <div {@attach menu} role="menu" class="float" aria-label="More tabs">
            {#each rest as t (t.id)}
              {@const l = label(t, false)}
              <button role="menuitem" onclick={() => { more = false; app.select(t); }}>
                <span>{@render who(t)}{l.name}</span><span class="ui">{[l.state, keys(app.strip.indexOf(t))].filter(Boolean).join(" · ")}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
    <button class="icon add" aria-label="New tab" title={`New tab ${keysOf("new-tab")}`} onclick={() => app.do("new-tab")}><svg viewBox="0 0 12 12"><path d="M6 2v8M2 6h8" /></svg></button>
  </div>
  <button class="icon gear" aria-label="Settings" title={`Settings ${keysOf("settings")}`} aria-pressed={!!app.settings} onclick={() => (app.settings ? app.dismiss() : app.do("settings"))}><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.2" /><path d="M8 1.6v1.9M8 12.5v1.9M1.6 8h1.9M12.5 8h1.9M3.5 3.5l1.3 1.3M11.2 11.2l1.3 1.3M12.5 3.5l-1.3 1.3M4.8 11.2l-1.3 1.3" /><circle cx="8" cy="8" r="4.6" /></svg></button>
  <button class="icon help" aria-label="Keyboard shortcuts" aria-expanded={app.overlay === "shortcuts"} title={`Keyboard shortcuts ${keysOf("shortcuts")}`} onclick={() => app.do("shortcuts")}>?</button>
</header>

{#snippet who(t: Session)}{@const id = agentIn(t)}{#if id}<Mark of={id} />{/if}{/snippet}
{#snippet cross()}<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>{/snippet}

<style>
  header { height: 40px; flex: none; display: flex; align-items: center; padding: 0 92px; position: relative; font-size: 12px; --wails-draggable: drag; }
  [role="tablist"] { flex: 1; min-width: 0; display: flex; justify-content: center; align-items: center; gap: 4px; }
  [role="tab"], .more > button { color: var(--muted); padding: 4px 10px; border-radius: 4px; display: flex; gap: 4px; min-width: 0; white-space: nowrap; --wails-draggable: no-drag; }
  .tab:hover, .more > button:hover { background: var(--l1); }
  [aria-selected="true"], .more .name { color: var(--text); }
  [role="tab"] :global(.mark-of) { align-self: center; margin-right: 2px; }
  .tab { display: flex; align-items: center; min-width: 0; border-radius: 4px; }
  .tab [role="tab"] { padding-right: 2px; }
  .icon { width: 24px; height: 24px; flex: none; display: grid; place-items: center; border-radius: 4px; color: var(--muted); --wails-draggable: no-drag; }
  .icon:hover { background: var(--l2); color: var(--text); }
  .icon svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.2; stroke-linecap: round; }
  /* They take up their room while hidden, so nothing moves under the pointer. */
  .x, .add { opacity: 0; }
  .tab:hover .x, .x:focus-visible, header:hover .add, .add:focus-visible { opacity: 1; }
  .help { position: absolute; right: 16px; font-size: 13px; }
  .gear { position: absolute; right: 44px; } .gear svg { width: 15px; height: 15px; } .gear[aria-pressed="true"] { color: var(--text); }
  .icon svg { transition: rotate 0.3s cubic-bezier(0.2, 0, 0, 1), scale 0.12s; } .icon:active svg { scale: 0.8; }
  .add:hover svg { rotate: 90deg; } .x:hover svg { rotate: 90deg; }
  .gear:hover svg { rotate: 30deg; } .gear[aria-pressed="true"] svg { rotate: 90deg; }
  .help[aria-expanded="true"] { color: var(--text); background: var(--l2); }
  .x, .add { transition: opacity 0.12s, background-color 0.12s; }
  .chev { display: inline-block; font-style: normal; transition: rotate 0.2s; } .chev.up { rotate: 180deg; }
  .busy { animation: busy 1.2s ease-in-out infinite alternate; } @keyframes busy { to { opacity: 0.35; } }
  .tab { transition: background-color 0.3s, box-shadow 0.3s; }
  .rang { background: var(--l2); box-shadow: inset 0 0 0 1px var(--accent); }
  .name { overflow: hidden; text-overflow: ellipsis; max-width: 200px; }
  .bad { color: var(--err); }
  .more { position: relative; --wails-draggable: no-drag; }
  .more .float { position: absolute; right: 0; top: 30px; width: 300px; padding: 6px; font-size: 13px; z-index: 5; }
  [role="menuitem"] { width: 100%; display: flex; gap: 8px; align-items: baseline; padding: 6px 10px; border-radius: 4px; color: var(--text); }
  [role="menuitem"]:hover, [role="menuitem"]:focus-visible { background: var(--l1); }
  [role="menuitem"] .ui { margin-left: auto; }
</style>
