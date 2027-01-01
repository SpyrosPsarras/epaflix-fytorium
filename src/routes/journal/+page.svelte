<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PhotoUpdates from '$lib/PhotoUpdates.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Plant journal | Fytorium</title></svelte:head>
<TopBar title="Plant journal" />
<p>All photo updates, newest taken date first.</p>
<PhotoUpdates updates={data.updates} />
