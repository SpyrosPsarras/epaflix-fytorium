<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PhotoUpdates from '$lib/PhotoUpdates.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Photos of {data.plant.display_name} | Fytorium</title></svelte:head>
<TopBar title={'Photos of ' + data.plant.display_name} back={{ href: '/plants/' + data.plant.id, label: 'plant' }} />
<PhotoUpdates updates={data.updates} />
