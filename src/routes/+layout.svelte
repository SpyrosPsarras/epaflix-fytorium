<script lang="ts">
  import '$lib/theme.css';
  import TabBar from '$lib/TabBar.svelte';
  let { children, data } = $props();
</script>
<main class:tabs={data.role}>{@render children()}</main>
{#if data.role}<TabBar role={data.role} />{/if}
<style>
  main { max-width: 42rem; margin: auto; padding: env(safe-area-inset-top) 1rem 1.5rem; }
  .tabs { padding-bottom: calc(80px + 1.5rem + env(safe-area-inset-bottom)); }
</style>
