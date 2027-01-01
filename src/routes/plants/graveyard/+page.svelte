<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PlantList from '$lib/PlantList.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Graveyard | Fytorium</title></svelte:head>
<TopBar title="Graveyard" back={{ href: '/plants', label: 'Plants' }} />
<p>History and photos stay here, without care tasks. Open a plant to restore it.</p>
<PlantList plants={data.plants} />
