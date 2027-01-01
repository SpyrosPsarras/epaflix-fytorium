<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import SiteForm from '$lib/SiteForm.svelte';
</script>

<svelte:head><title>Create site | Fytorium</title></svelte:head>
<TopBar title="Create site" back={{ href: '/sites', label: 'Sites' }} />
<SiteForm />
