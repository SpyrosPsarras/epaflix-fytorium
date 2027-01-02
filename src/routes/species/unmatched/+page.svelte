<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Unmatched species | Fytorium</title></svelte:head>
<TopBar title="Open Plantbook unmatched species" back={{ href: '/more', label: 'More' }} />
<p>Rule estimates and other sources still apply. Open a species card to retry its match.</p>
<ul>
  {#each data.species as species}
    <li><a href={'/species/' + species.gbif_key}>{species.canonical_name}</a>: {species.status.replaceAll('_', ' ')}</li>
  {:else}<li>No unmatched species.</li>{/each}
</ul>
