<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PlantList from '$lib/PlantList.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Graveyard | Fytorium</title></svelte:head>
<TopBar title="Graveyard" back={{ href: '/plants', label: 'Plants' }} />
<PlantList plants={data.plants} note="History and photos stay here, without care tasks. Open a plant to restore it."><p>No plants in the graveyard.</p></PlantList>
