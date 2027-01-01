<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
  const roles = { owner: 'Owner', family: 'Family', sitter: 'Sitter' };
  const groups = $derived([
    { heading: 'You', rows: [{ href: '/settings/notifications', title: 'Notifications', text: 'Reminders, alerts and devices' }] },
    { heading: 'Household', rows: data.role === 'owner' ? [
      { href: '/settings', title: 'Household settings', text: 'Time zone, weather location and feed' },
      { href: '/members', title: 'Members', text: 'People and invites' },
    ] : [] },
    { heading: 'Tools', rows: [
      ...(data.role === 'owner' ? [{ href: '/import', title: 'Import from Planta', text: 'Bring plants over from Planta' }] : []),
      ...(data.role !== 'sitter' ? [{ href: '/species/unmatched', title: 'Species without care data', text: 'Species with no care data from Open Plantbook' }] : []),
    ] },
  ].filter(group => group.rows.length));
  function confirmLogout(event: SubmitEvent) {
    if (!confirm('Log out of Fytorium?')) event.preventDefault();
  }
</script>
<svelte:head><title>More | Fytorium</title></svelte:head>
<TopBar title="More" />
<p class="member"><strong>{data.name}</strong><span>{data.role ? roles[data.role] : ''}</span></p>
{#each groups as group (group.heading)}
  <h2>{group.heading}</h2>
  {#each group.rows as row (row.href)}<a class="row" href={row.href}><strong>{row.title}</strong> <span>{row.text}</span></a>{/each}
{/each}
<hr />
<form method="POST" action="/auth/logout" onsubmit={confirmLogout}><button>Log out</button></form>
<style>
  .member, .row { display: flex; flex-direction: column; justify-content: center; margin: 0; }
  .member strong { font-size: 1.375rem; font-weight: 400; overflow-wrap: anywhere; }
  .row { min-height: 72px; color: inherit; text-decoration: none; }
  .row strong { font-weight: 400; }
  span { color: var(--muted); font-size: .875rem; }
  h2 { margin: 1rem 0 0; font-size: .875rem; font-weight: 500; }
  hr { border: 0; border-top: 1px solid var(--divider); margin: 1rem 0; }
  button { border: 0; padding: .5rem; }
</style>
