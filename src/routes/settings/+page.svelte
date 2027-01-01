<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import FeedSettings from '$lib/FeedSettings.svelte';
  import HouseholdTimezoneForm from '$lib/HouseholdTimezoneForm.svelte';
  import WeatherLocationForm from '$lib/WeatherLocationForm.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>Household settings | Fytorium</title></svelte:head>
<TopBar title="Household settings" back={{ href: '/more', label: 'More' }} />
<FeedSettings settings={data.feedSettings} />
{#if data.isOwner}<HouseholdTimezoneForm timezone={data.timezone} timezones={data.timezones} />{/if}
<WeatherLocationForm location={data.location} canEdit={data.canEditLocation} />
{#if data.isOwner}<p><a href="/species/unmatched">Open Plantbook unmatched species</a></p>{/if}
