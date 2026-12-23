<script lang="ts">
  import { app } from "../app.svelte";
  import { fromSide } from "../motion";
  import { settings } from "../settings.svelte";
</script>

<div class="notices" aria-live="polite" aria-label="Notifications" style:bottom={settings.reid ? "60px" : "20px"}>
  {#each app.notices as n (n.id)}
    <div {@attach fromSide} class="notice float" role="status">
      <button class="main" onclick={() => app.openNotice(n)}>
        <span class="head">
          {#if n.bad}<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="6" cy="6" r="5" /><path d="M4 4l4 4M8 4l-4 4" /></svg>{/if}
          <b class:bad={n.bad}>{n.title}</b><span class="ui">{n.where}</span>
        </span>
        <code>{n.command}</code>
        {#if n.detail}<span class="ui">{n.detail}</span>{/if}
      </button>
      <button class="x" aria-label="Dismiss notification" title="Dismiss" onclick={() => app.dismissNotice(n.id)}><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg></button>
    </div>
  {/each}
</div>

<style>
  .notices { position: fixed; right: 24px; z-index: 10; width: min(360px, calc(100vw - 48px)); display: flex; flex-direction: column; gap: 8px; pointer-events: none; }
  .notice { display: flex; align-items: flex-start; gap: 8px; padding: 12px 8px 12px 16px; pointer-events: auto; }
  .notice:global([data-leaving]) { position: absolute; left: 0; right: 0; bottom: 0; z-index: -1; }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .head { display: flex; align-items: center; gap: 8px; font: 400 calc(13px * var(--k)) / calc(20px * var(--k)) var(--ui); }
  .head svg { flex: none; color: var(--err); }
  .head b { flex: none; font-weight: 500; color: var(--text); } .head b.bad { color: var(--err); }
  .head .ui, code { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  code { font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--mono); color: var(--body); }
  .main:hover code { color: var(--text); }
  .x { flex: none; width: 24px; height: 24px; margin-top: -2px; display: grid; place-items: center; border-radius: 4px; color: var(--muted); }
  .x:hover { background: var(--l1); color: var(--text); }
</style>
