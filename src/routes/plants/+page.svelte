<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PlantList from '$lib/PlantList.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Plants | Fytorium</title></svelte:head>
<TopBar title="Plants" />
<p><a href="/plants/new">Add plant</a> · <a href="/sites">Sites</a> · <a href="/plants/graveyard">Graveyard</a></p>
<PlantList plants={data.plants} />
