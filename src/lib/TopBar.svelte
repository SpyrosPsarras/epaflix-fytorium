<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '$lib/Icon.svelte';
  // back names the page it opens, such as { href: '/plants', label: 'Plants' }.
  let { title, back, actions }: { title: string; back?: { href: string; label: string }; actions?: Snippet } = $props();
</script>
<header>
  {#if back}<a class="icon-button" href={back.href} aria-label={'Back to ' + back.label}><Icon name="back" /></a>{/if}
  <h1>{title}</h1>
  {@render actions?.()}
</header>
<style>
  header { display: flex; align-items: center; min-height: 64px; margin: 0 -.5rem; }
  h1 { flex: 1; min-width: 0; margin: 0; padding: 0 .5rem; font-size: 1.375rem; font-weight: 400; line-height: 1.3; overflow-wrap: anywhere; }
</style>
