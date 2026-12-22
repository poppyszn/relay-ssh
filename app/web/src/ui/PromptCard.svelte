<script lang="ts">
  import { rise } from "../motion";
  import { app } from "../app.svelte";
  import type { Session } from "../session/session.svelte";
  import { save, settings } from "../settings.svelte";
  import { here, lastUsed, uses, type Offer } from "../vault";
  let { session: s, active }: { session: Session; active: boolean } = $props();

  const c = $derived(s.card), all = $derived(c ? [...c.fits, ...c.others] : []), o = $derived(c?.pick ?? c?.fits[0]);
  const what = $derived(c?.program || "Something"), exact = $derived(!!o && o.program && o.host);
  /** Return fills only when Relay could check the prompt and the entry is for exactly this. */
  const sure = $derived(!!c && c.checked && exact && !o!.moved && !c.refused);
  let at = $state(0);
  $effect(() => { c?.choosing; at = 0; });
  let promptEl = $state<HTMLElement>(), saveEl = $state<HTMLElement>(), focused: HTMLElement | undefined;
  // A card that comes up takes the keyboard, unless a dialog is in front or the tab is hidden.
  $effect(() => {
    const target = !active || app.covered ? undefined : c?.open ? promptEl : s.saving ? saveEl : undefined;
    if (target && target !== focused) { focused = target; target.focus({ preventScroll: true }); }
    if (!target) focused = undefined;
  });

  const since = () => performance.now() - (c?.at ?? 0);
  const choose = () => { if (c && all.length) s.card = { ...c, choosing: true, at: performance.now() }; };
  const pick = (x: Offer) => { if (c) s.card = { ...c, pick: x, choosing: false, at: performance.now() }; };
  const why = (x: Offer) => (x.program && x.host ? "" : !x.uses.length ? "isn't saved for anything yet" : x.host ? `saved for another program` : x.program ? "saved for another host" : "saved for something else");
  /** A key that types in the terminal, for when the card itself has the keyboard. */
  function typedData(e: KeyboardEvent): string | undefined {
    if (e.metaKey) return undefined;
    if (e.ctrlKey && !e.altKey && e.key.length === 1) {
      const n = e.key.toUpperCase().charCodeAt(0);
      return n >= 64 && n <= 95 ? String.fromCharCode(n - 64) : undefined;
    }
    if (e.key.length === 1) return e.key; // with ⌥ too: it is the character the layout gives
    if (e.key === "Backspace") return "\x7f";
    return undefined;
  }

  function keys(e: KeyboardEvent) {
    if (!active || app.covered || (e.target as Element).closest?.(".side")) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    const inCard = !!promptEl?.contains(e.target as Node) || !!saveEl?.contains(e.target as Node);
    if (s.saving && e.metaKey && !e.shiftKey && e.key === "Enter") { stop(); if (!e.repeat) void s.saveTyped(); return; }
    if (s.saving && e.key === "Escape") { stop(); if (!e.repeat) s.dropTyped(); return; }
    // The terminal takes these itself: ⌥ may begin an accent, and ⌘V pastes where the keyboard is.
    if (inCard && (e.key === "Alt" || e.key === "Dead" || e.metaKey && e.key.toLowerCase() === "v")) return s.focus();
    if (inCard && e.key === " " && (e.target as Element).closest?.("button")) return; // presses that button
    // Starting to type puts the card away and sends that key to the program, as the design says.
    if (inCard && !/^(Enter|Escape|Arrow|Tab)/.test(e.key)) {
      const d = typedData(e);
      if (d) {
        stop();
        if (s.saving) s.dropTyped();
        s.typeThrough(d);
        return;
      }
    }
    if (!c?.open) return;
    const early = e.repeat || since() < 400; // a key that was on its way before the card came
    if (c.choosing) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) { stop(); at = (at + step + all.length) % all.length; }
      else if (e.key === "Enter") { stop(); if (!early) pick(all[at]); }
      else if (e.key === "Escape") { stop(); s.card = { ...c, choosing: false, open: !!o }; }
      return;
    }
    if (e.key === "Escape") { stop(); s.closeCard(); }
    else if (e.metaKey && e.key === "ArrowDown") { stop(); choose(); }
    else if (e.key === "Enter") {
      if ((e.target as Element).closest?.(".card button")) return;
      stop();
      if (early) return;
      if (c.locked) { if (e.metaKey) app.do("vault"); }
      else if (o && e.metaKey && e.shiftKey) void s.fill(o, true);
      else if (o && sure && !e.metaKey) void s.fill(o);
    }
  }
</script>

<svelte:window onkeydowncapture={keys} />

{#if c?.open}
  <div {@attach rise} class="panel float card" role="dialog" aria-label={`${what} is asking for a password`} tabindex="-1" bind:this={promptEl}>
    <p class="ui">{what} is asking for a password{c.target ? ` · ${here(c.target)}` : ""} · {c.checked ? `checked: the prompt comes from ${what} on this Mac` : "not checked"}</p>
    {#if c.locked}
      <h2>The vault is locked</h2>
      <p>Unlock it to see whether it has this password, or just type it.</p>
      <div class="row"><button class="b" onclick={() => app.do("vault")}>Unlock the vault <kbd>⌘↵</kbd></button><button class="b" onclick={() => s.closeCard()}>Type it myself <kbd>Esc</kbd></button></div>
    {:else if c.choosing}
      <div class="all" role="listbox" aria-label="Vault entries">
        {#each all as x, i (x.id)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div role="option" tabindex="-1" aria-selected={i === at} class:on={i === at} {@attach (el) => { if (i === at) el.scrollIntoView({ block: "nearest" }); }} onclick={() => pick(x)}><span class="name">{x.name}</span><span class="ui">{uses(x)}{why(x) ? ` · ${why(x)}` : ""}</span></div>
        {/each}
      </div>
      <p class="ui">↑ ↓ to move · ↵ to look at it · Esc to go back</p>
    {:else if o}
      <div><h2>{o.name}</h2><p class="ui">Vault entry · {exact ? "may be used" : "saved"} for {uses(o)} · {lastUsed(o)}</p></div>
      {#if c.refused}<p class="warn">That password wasn't accepted. Trying it again may lock the account.</p>{/if}
      {#if !c.checked}<p class="warn">Relay can't check this prompt: {c.why}. Fill it only if you expected the question.</p>{/if}
      {#if !exact}<p class="warn">{!c.prompt && o.host ? `You use this password on this host, but haven't allowed it for ${c.program || "programs"} there.` : o.host ? `The host matches but the program doesn't. A different program may need a different password.` : o.program ? "This entry is for another host. Filling it sends that password here." : "This entry is for something else. Filling it sends that password here."}</p>
      {:else if o.moved}<p class="warn">This {what} isn't the program file that was used before. That happens after an update, and also when something pretends to be it.</p>{/if}
      <div class="row">
        {#if sure}<button class="b primary" onclick={() => s.fill(o)}>Fill <kbd>↵</kbd></button>
        {:else}
          <button class="b primary" onclick={() => s.closeCard()}>Type it myself <kbd>Esc</kbd></button>
          <button class="b" onclick={() => s.fill(o, true)}>{exact ? "Fill anyway" : "Fill once"} <kbd>⌘⇧↵</kbd></button>
          {#if c.program && c.target && (!exact || o.moved) && !c.refused}<button class="b" onclick={() => s.fill(o, true, true)}>Fill and allow {what} here</button>{/if}
        {/if}
        {#if all.length > 1}<button class="b" onclick={choose}>Choose another <kbd>⌘↓</kbd></button>{/if}
        {#if sure}<button class="b" onclick={() => s.closeCard()}>Type it myself <kbd>Esc</kbd></button>{/if}
      </div>
    {/if}
  </div>
{/if}

{#if s.saving}
  {@const k = s.saving}
  <div {@attach rise} class="panel float card" role="dialog" aria-label="Save this password?" tabindex="-1" bind:this={saveEl}>
    <h2>{k.id ? `Update the password in “${k.name}”?` : "Save this password in the vault?"}</h2>
    <p>It worked for {k.program} on {here(k.target)}. {k.exists ? "Relay will offer it the next time, and fill it only when you press ↵." : "You don't have a vault yet. Creating one takes a master password, and Relay then keeps this one in it."}</p>
    <div class="row">
      <button class="b primary" onclick={() => s.saveTyped()}>{k.id ? "Update" : k.exists ? "Save" : "Create a vault"} <kbd>⌘↵</kbd></button>
      <button class="b" onclick={() => s.dropTyped()}>Not now</button>
      <button class="b" onclick={() => { settings.neverSave = { ...settings.neverSave, [`${k.program} ${k.target}`]: true }; save(); s.dropTyped(); }}>Never for {here(k.target)}</button>
    </div>
  </div>
{/if}

<style>
  .card { margin: 10px 0 0; max-width: 680px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
  .card:focus { outline: none; }
  .card:focus h2 { text-decoration: underline; text-decoration-color: var(--accent); text-underline-offset: 4px; text-decoration-thickness: 2px; }
  p, h2 { margin: 0; } p.ui { font-size: calc(12px * var(--k)); line-height: calc(16px * var(--k)); }
  .warn { color: var(--warn); }
  .all { max-height: 240px; overflow-y: auto; margin: 0 -8px; }
  .all > div { padding: 5px 8px; border-radius: 4px; display: flex; gap: 12px; justify-content: space-between; }
  .all .on, .all > div:hover { background: var(--l1); }
  .name { color: var(--text); white-space: nowrap; } .all .ui { text-align: right; }
</style>
