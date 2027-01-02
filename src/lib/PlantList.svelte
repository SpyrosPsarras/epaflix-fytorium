<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '$lib/Icon.svelte';
  import Thumbnail from '$lib/Thumbnail.svelte';
  import { lateLabel, plantsBySite, type Plant } from '$lib/plants';
  // children shows when there are no plants at all. A site's own page needs no site names.
  let { plants, late = {}, sites = true, note, children }: { plants: Plant[]; late?: Record<string, number>; sites?: boolean; note?: string; children: Snippet } = $props();
  let query = $state('');
  let search: HTMLInputElement;
  const wanted = $derived(query.trim());
  const groups = $derived(plantsBySite(plants.filter(plant =>
    [plant.display_name, plant.scientific_name, plant.site_name ?? ''].some(name => name.toLowerCase().includes(wanted.toLowerCase())))));
</script>

<div class="search">
  <Icon name="search" />
  <label class="visually-hidden" for="plant-search">Search plants</label>
  <input id="plant-search" type="search" bind:this={search} bind:value={query} placeholder="Search plants" />
</div>
{#if note}<p class="note">{note}</p>{/if}
{#if plants.length === 0}<div class="empty">{@render children()}</div>
{:else if groups.length === 0}
  <div class="empty">
    <p>No plant called "{wanted}"</p>
    <button onclick={() => { query = ''; search.focus(); }}>Clear search</button>
  </div>
{/if}
{#each groups as group (group.siteId)}
  {#if sites}<h2>{#if group.siteId}<a href={'/sites/' + group.siteId}>{group.siteName}</a>{:else}Site deleted{/if}</h2>{/if}
  <div class="grid">
    {#each group.plants as plant (plant.id)}
      <article>
        <div class="cover">
          <Thumbnail src={plant.cover_photo_id ? '/api/photos/' + plant.cover_photo_id + '/thumb' : null} alt={'Cover photo of ' + plant.display_name}
            placeholder="No plant photo yet" name={plant.display_name} size="100%" loading="lazy" />
          {#if late[plant.id]}<span>{lateLabel(late[plant.id])}</span>{/if}
        </div>
        <h3><a href={'/plants/' + plant.id}>{plant.display_name}</a></h3>
        {#if plant.status === 'graveyard'}<p>In the graveyard since <span class="date">{plant.graveyard_on}</span></p>
        {:else if sites}<p class="site">{plant.site_name ?? 'Site deleted'}</p>{/if}
      </article>
    {/each}
  </div>
{/each}
<style>
  .search { position: relative; margin-top: .5rem; }
  .search :global(svg) { position: absolute; left: .75rem; top: 1rem; color: var(--muted); pointer-events: none; }
  input { box-sizing: border-box; width: 100%; height: 3.5rem; font: inherit; padding: 0 .75rem 0 3.25rem; }
  input::placeholder { color: var(--muted); opacity: 1; }
  .note { margin: .5rem 0 0; color: var(--muted); font-size: .875rem; }
  .empty { padding: 3rem 1rem; text-align: center; overflow-wrap: anywhere; }
  h2 { margin: .75rem 0 .25rem; font-size: 1rem; font-weight: 500; overflow-wrap: anywhere; }
  h2 a { display: flex; align-items: center; min-height: 48px; color: inherit; text-decoration: none; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr)); gap: 1rem .75rem; margin-top: .25rem; }
  .search + .grid { margin-top: 1rem; }
  article { position: relative; min-width: 0; overflow-wrap: anywhere; }
  .cover { position: relative; --radius: 1rem; --initial: 2.25rem; }
  .cover span { position: absolute; bottom: .5rem; left: 50%; translate: -50%; padding: .125rem .5rem; border-radius: 1rem; background: var(--error); color: var(--on-error); font-size: .6875rem; font-weight: 500; white-space: nowrap; }
  h3, .site { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; }
  h3 { -webkit-line-clamp: 2; line-clamp: 2; margin: .375rem 0 0; font-size: .875rem; font-weight: 500; }
  h3 a { color: inherit; text-decoration: none; }
  /* The link covers its tile, so the photo opens the plant too. */
  h3 a::after { content: ''; position: absolute; inset: 0; border-radius: 1rem; }
  h3 a:focus-visible { outline: none; }
  h3 a:focus-visible::after { outline: 3px solid var(--primary); outline-offset: 2px; }
  article p { margin: .25rem 0 0; color: var(--muted); font-size: .75rem; }
  .date { white-space: nowrap; }
  .site { -webkit-line-clamp: 1; line-clamp: 1; }
</style>
