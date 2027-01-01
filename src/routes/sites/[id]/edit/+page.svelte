<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import SiteForm from '$lib/SiteForm.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>

<svelte:head><title>Edit site | Fytorium</title></svelte:head>
<TopBar title="Edit site" back={{ href: '/sites/' + data.site.id, label: 'site' }} />
{#key data.site.id}<SiteForm site={data.site} />{/key}
