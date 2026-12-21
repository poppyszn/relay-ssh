<script lang="ts">
  import { app } from "../app.svelte";
  import { settings } from "../settings.svelte";
</script>

<div class="notices" aria-live="polite" aria-label="Notifications" style:bottom={settings.reid ? "60px" : "20px"}>
  {#each app.notices as n (n.id)}
    <div class="notice float" class:bad={n.bad} role="status">
      <button class="main" onclick={() => app.openNotice(n)}>
        <span class="head"><b>{n.title}</b><span class="ui"> · {n.where}</span></span>
        <span class="cmd">{n.command}</span>
        <span class="ui">{n.detail}</span>
      </button>
      <button class="x" aria-label="Dismiss notification" title="Dismiss" onclick={() => app.dismissNotice(n.id)}>×</button>
    </div>
  {/each}
</div>

<style>
  .notices { position: fixed; right: 24px; z-index: 10; width: min(380px, calc(100vw - 48px)); display: flex; flex-direction: column; gap: 8px; pointer-events: none; }
  .notices:empty { display: none; }
  .notice { display: flex; align-items: flex-start; gap: 10px; padding: 10px 10px 10px 12px; pointer-events: auto; border-left: 2px solid var(--line); }
  .notice.bad { border-left-color: var(--err); }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; text-align: left; color: var(--body); }
  .main:hover .cmd { color: var(--text); }
  .head { font: 400 calc(12px * var(--k)) / calc(16px * var(--k)) var(--ui); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .head b { font-weight: 500; color: var(--text); }
  .notice.bad .head b { color: var(--err); }
  .cmd { font: 400 calc(13px * var(--k)) / calc(18px * var(--k)) var(--mono); color: var(--body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .x { flex: none; width: 20px; height: 20px; display: grid; place-items: center; border-radius: 4px; color: var(--muted); font: 400 15px/1 var(--ui); }
  .x:hover { background: var(--l1); color: var(--text); }
</style>
