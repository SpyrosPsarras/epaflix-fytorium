<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import Icon from '$lib/Icon.svelte';
  import Menu from '$lib/Menu.svelte';
  import PlantList from '$lib/PlantList.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Plants | Fytorium</title></svelte:head>
<TopBar title="Plants">
  {#snippet actions()}
    <a class="icon-button" href="/plants/new" aria-label="Add plant"><Icon name="add" /></a>
    <Menu label="More options"><a href="/sites">Sites</a><a href="/plants/graveyard">Graveyard</a></Menu>
  {/snippet}
</TopBar>
<PlantList plants={data.plants} late={data.late}>
  <h2>No plants yet</h2>
  <a class="button" href="/plants/new">Add your first plant</a>
</PlantList>
<style>
  h2 { font-size: 1.5rem; font-weight: 400; }
  .button { display: inline-flex; align-items: center; box-sizing: border-box; border: 0; background: var(--primary); color: var(--on-primary); text-decoration: none; }
</style>
