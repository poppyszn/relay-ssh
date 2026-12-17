<script lang="ts">
  import { change, settings, type Helper } from "../settings.svelte";
  import { models } from "./found.svelte";
  let { of: h, whose = "", then = () => {} }: { of: Helper; whose?: string; then?: () => void } = $props();
  const all = $derived(models(h)), now = $derived(settings.model[h]);
</script>

<select aria-label={whose ? `Model for ${whose}` : "Model"} value={now} onchange={(e) => { change("model", { ...settings.model, [h]: e.currentTarget.value }); then(); }}>{#if !all.some(([id]) => id === now)}<option value={now}>{now}</option>{/if}{#each all as [id, name] (id)}<option value={id}>{name}</option>{/each}</select>
