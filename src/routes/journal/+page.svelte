<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PhotoUpdates from '$lib/PhotoUpdates.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Journal | Fytorium</title></svelte:head>
<TopBar title="Journal" />
<PhotoUpdates updates={data.updates} showPlant />
