<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PhotoUpdates from '$lib/PhotoUpdates.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>{data.plant.display_name} updates | Fytorium</title></svelte:head>
<TopBar title={data.plant.display_name + ' updates'} back={{ href: '/plants/' + data.plant.id, label: 'plant' }} />
<PhotoUpdates updates={data.updates} />
