<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PlantList from '$lib/PlantList.svelte';
  import CustomTaskSettings from '$lib/CustomTaskSettings.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>{data.site.name} | Fytorium</title></svelte:head>
<TopBar title={data.site.name} back={{ href: '/sites', label: 'Sites' }} />
<p>{data.site.location} · {data.site.light.replaceAll('_', ' ')}</p>
<p><a href={'/sites/' + data.site.id + '/edit'}>Edit site</a> · <a href="/plants/new">Add plant</a></p>
<CustomTaskSettings tasks={data.customTasks} siteId={data.site.id} />
<h2>Plants on this site</h2>
<PlantList plants={data.plants} late={data.late} sites={false}><p>No plants here yet.</p></PlantList>
