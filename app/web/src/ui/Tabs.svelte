<script lang="ts">
  import { app, label } from "../app.svelte";

  let width = $state(1200), more = $state(false);
  const room = $derived(Math.max(1, Math.floor((width - 260) / 150)));
  // The first tabs stay put; the one in front takes the last place when it would be hidden.
  const shown = $derived.by(() => {
    if (app.tabs.length <= room) return app.tabs;
    const first = app.tabs.slice(0, room), now = app.current;
    return now && !first.includes(now) ? [...first.slice(0, -1), now] : first;
  });
  const rest = $derived(app.tabs.filter((t) => !shown.includes(t)));
  const keys = (i: number) => (i < 8 ? `⌘${i + 1}` : i === app.tabs.length - 1 ? "⌘9" : "");
</script>

<svelte:window onpointerdown={(e) => { if (!(e.target as Element).closest(".more")) more = false; }} />

<header bind:clientWidth={width}>
  <div role="tablist">
    {#each shown as t (t.id)}
      {@const l = label(t, t.id === app.active)}
      <div class="tab">
        <button role="tab" aria-selected={t.id === app.active} title={t.remote ? t.heading : t.cwd} onclick={() => app.select(t)} onauxclick={(e) => { if (e.button === 1) app.close(t); }}>
          <span class="name">{l.name}</span>{#if l.state}<span class:bad={l.bad}>· {l.state}</span>{/if}
        </button>
        <button class="icon x" aria-label={`Close ${l.name}`} title="Close tab ⌘W" onclick={() => app.close(t)}>{@render cross()}</button>
      </div>
    {/each}
    {#if rest.length}
      <div class="more">
        <button aria-haspopup="menu" aria-expanded={more} onclick={() => (more = !more)}><span class="name">+{rest.length} more ▾</span></button>
        {#if more}
          <div role="menu" class="float" aria-label="More tabs">
            {#each rest as t (t.id)}
              {@const l = label(t, false)}
              <button role="menuitem" onclick={() => { more = false; app.select(t); }}>
                <span>{l.name}</span><span class="ui">{[l.state, keys(app.tabs.indexOf(t))].filter(Boolean).join(" · ")}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
    <button class="icon add" aria-label="New tab" title="New tab ⌘T" onclick={() => app.do("new-tab")}><svg viewBox="0 0 12 12"><path d="M6 2v8M2 6h8" /></svg></button>
  </div>
  <button class="icon help" aria-label="Keyboard shortcuts" title="Keyboard shortcuts ⌘/" onclick={() => app.do("shortcuts")}>?</button>
</header>

{#snippet cross()}<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>{/snippet}

<style>
  header { height: 40px; flex: none; display: flex; align-items: center; padding: 0 92px; position: relative; font-size: 12px; --wails-draggable: drag; }
  [role="tablist"] { flex: 1; min-width: 0; display: flex; justify-content: center; align-items: center; gap: 4px; }
  [role="tab"], .more > button { color: var(--muted); padding: 4px 10px; border-radius: 4px; display: flex; gap: 4px; min-width: 0; white-space: nowrap; --wails-draggable: no-drag; transition: background 80ms; }
  .tab:hover, .more > button:hover { background: var(--l1); }
  [aria-selected="true"], .more .name { color: var(--text); }
  .tab { display: flex; align-items: center; min-width: 0; border-radius: 4px; transition: background 80ms; }
  .tab [role="tab"] { padding-right: 2px; }
  .icon { width: 24px; height: 24px; flex: none; display: grid; place-items: center; border-radius: 4px; color: var(--muted); --wails-draggable: no-drag; transition: opacity 80ms; }
  .icon:hover { background: var(--l2); color: var(--text); }
  .icon svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.2; stroke-linecap: round; }
  /* They take up their room while hidden, so nothing moves under the pointer. */
  .x, .add { opacity: 0; }
  .tab:hover .x, .x:focus-visible, header:hover .add, .add:focus-visible { opacity: 1; }
  .help { position: absolute; right: 16px; font-size: 13px; }
  .name { overflow: hidden; text-overflow: ellipsis; max-width: 200px; }
  .bad { color: var(--err); }
  .more { position: relative; --wails-draggable: no-drag; }
  .more .float { position: absolute; right: 0; top: 30px; width: 300px; padding: 6px; font-size: 13px; z-index: 5; }
  [role="menuitem"] { width: 100%; display: flex; gap: 8px; align-items: baseline; padding: 6px 10px; border-radius: 4px; color: var(--text); }
  [role="menuitem"]:hover, [role="menuitem"]:focus-visible { background: var(--l1); }
  [role="menuitem"] .ui { margin-left: auto; }
</style>
