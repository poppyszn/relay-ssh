<script lang="ts">
  import { mark, type AgentId } from "./agents";
  let { of: id }: { of: AgentId } = $props();
</script>

{@html mark(id)}
