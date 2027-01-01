<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import PlantForm from '$lib/PlantForm.svelte';
  import SpeciesPicker from '$lib/SpeciesPicker.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Add plant | Fytorium</title></svelte:head>
<TopBar title="Add plant" back={{ href: '/plants', label: 'Plants' }} />
<SpeciesPicker allowIdentification remaining={data.remaining}>
  {#snippet children(candidate, searchId, confirmed)}
    <PlantForm sites={data.sites} {candidate} {searchId} {confirmed} />
  {/snippet}
</SpeciesPicker>
