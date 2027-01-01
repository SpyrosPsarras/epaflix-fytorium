<script lang="ts">
  import { page } from '$app/state';
  import Icon, { type IconName } from '$lib/Icon.svelte';
  let { role }: { role: 'owner' | 'family' | 'sitter' } = $props();
  const tabs: { href: string; label: string; icon: IconName; paths: string[] }[] = [
    { href: '/', label: 'Today', icon: 'check', paths: ['/upcoming'] },
    { href: '/plants', label: 'Plants', icon: 'plants', paths: ['/plants', '/sites', '/species'] },
    { href: '/journal', label: 'Journal', icon: 'journal', paths: ['/journal'] },
    { href: '/more', label: 'More', icon: 'menu', paths: ['/more', '/settings', '/members', '/import'] },
  ];
  // Sitters may not open the plant list or the journal. A plant they open from Today belongs to Today.
  const shown = $derived(role === 'sitter' ? tabs.filter(tab => tab.label === 'Today' || tab.label === 'More') : tabs);
  const path = $derived(page.url.pathname);
  const current = $derived(shown.find(tab => tab.paths.some(prefix => path === prefix || path.startsWith(prefix + '/')))?.href ?? '/');
</script>
<nav aria-label="Main">
  {#each shown as tab (tab.href)}
    <a href={tab.href} aria-current={tab.href === current ? 'page' : undefined}><span><Icon name={tab.icon} /></span>{tab.label}</a>
  {/each}
</nav>
<style>
  nav { position: fixed; inset: auto 0 0; z-index: 2; display: flex; justify-content: center; background: var(--card); padding-bottom: env(safe-area-inset-bottom); }
  a { flex: 1; max-width: 10.5rem; height: 80px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; color: var(--muted); font-size: .75rem; font-weight: 500; text-decoration: none; }
  a[aria-current] { color: var(--text); }
  a:focus-visible { outline-offset: -3px; }
  span { display: grid; place-items: center; width: 64px; height: 32px; border-radius: 16px; }
  a[aria-current] span { background: var(--selected); color: var(--on-selected); }
</style>
