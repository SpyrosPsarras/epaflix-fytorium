<script lang="ts">
  import HomeFeed from '$lib/HomeFeed.svelte';
  import { iosMode } from '$lib/ios';
  import Today from '$lib/Today.svelte';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
  const hintKey = 'fytorium-home-screen-hint-dismissed';
  let homeScreenHint = $state(false);
  $effect(() => { homeScreenHint = iosMode(navigator) === 'tab' && !localStorage.getItem(hintKey); });
  function dismissHint() {
    homeScreenHint = false;
    localStorage.setItem(hintKey, '1');
  }
</script>
<svelte:head><title>Fytorium</title></svelte:head>
<Today list={data.tasks} role={data.identity.member.role} noPlants={data.plantCount === 0} next={'next' in data ? data.next : null}>
  {#if homeScreenHint}
  <aside aria-label="Add to home screen"><p>Use Fytorium like an app. In Safari, tap Share, then Add to Home Screen. <a href="/settings/notifications">Notifications</a> need this too.</p><button onclick={dismissHint}>Do not show again</button></aside>
  {/if}
  {#if data.feed}
    <HomeFeed cards={data.feed.cards} weather={'weather' in data.feed ? data.feed.weather : undefined} sitter={data.identity.member.role === 'sitter'} />
  {/if}
</Today>
<style>
  aside { padding: 1rem; margin-bottom: 1rem; background: var(--card); border-radius: 1.5rem; }
  aside p { margin-top: 0; }
</style>
