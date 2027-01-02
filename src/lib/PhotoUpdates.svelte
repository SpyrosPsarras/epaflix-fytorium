<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import Icon from '$lib/Icon.svelte';
  import { healthLabel, photoDay, photoName, type PhotoUpdate } from '$lib/photos';
  // The journal mixes plants, so its cards name and link the plant.
  let { updates, showPlant = false }: { updates: PhotoUpdate[]; showPlant?: boolean } = $props();
  let busy = $state(false);
  let notice = $state<{ role: 'status' | 'alert'; text: string }>();
  let menu = $state<string>();
  let trigger: HTMLButtonElement | undefined;
  $effect(() => {
    if (!notice) return;
    const timer = setTimeout(() => { notice = undefined; }, 10000);
    return () => clearTimeout(timer);
  });
  function toggleMenu(event: MouseEvent, id: string) {
    trigger = event.currentTarget as HTMLButtonElement;
    menu = menu === id ? undefined : id;
    trigger.focus(); // Safari does not focus a tapped button.
  }
  function closeMenu() {
    menu = undefined;
    trigger?.focus();
  }
  function leaveMenu(event: FocusEvent) {
    const next = event.relatedTarget;
    if (next instanceof Node && !(event.currentTarget as HTMLElement).contains(next)) menu = undefined;
  }
  async function change(photo: PhotoUpdate, action: 'cover' | 'delete') {
    closeMenu();
    if (action === 'delete' && !confirm('Delete this photo update and its photos?')) return;
    const done = action === 'cover' ? photo.plant_name + "'s cover photo changed" : 'Deleted ' + photoName(photo, updates);
    busy = true;
    notice = undefined;
    try {
      const response = await fetch('/api/photos/' + photo.id + (action === 'cover' ? '/cover' : ''), { method: action === 'cover' ? 'PUT' : 'DELETE' });
      if (!response.ok) { notice = { role: 'alert', text: (await response.json()).message ?? 'Could not change the photo update.' }; return; }
      await invalidateAll();
      notice = { role: 'status', text: done };
    } catch { notice = { role: 'alert', text: 'Could not reach Fytorium. Try again.' }; }
    finally { busy = false; }
  }
</script>
<svelte:window onkeydown={event => { if (menu && event.key === 'Escape') closeMenu(); }} />
{#if updates.length === 0}<p>No photo updates yet.</p>{/if}
<div class="cards">
  {#each updates as photo (photo.id)}
    {@const name = photoName(photo, updates)}
    <article>
      <a class="photo" href={'/api/photos/' + photo.id + '/original'} aria-label={'Open ' + name}>
        <img src={'/api/photos/' + photo.id + '/display'} alt={'Photo of ' + photo.plant_name} loading="lazy" />
      </a>
      <div class="row">
        {#if showPlant}<h2><a href={'/plants/' + photo.plant_id}>{photo.plant_name}</a></h2><span aria-hidden="true">·</span>{/if}
        <time datetime={photo.taken_on}>{photoDay(photo.taken_on)}</time>
        <div class="actions" onfocusout={leaveMenu}>
          <button class="icon-button" aria-label={'Actions for ' + name} aria-expanded={menu === photo.id} onclick={event => toggleMenu(event, photo.id)}><Icon name="more" /></button>
          {#if menu === photo.id}
            <div class="menu">
              {#if !photo.is_cover}<button disabled={busy} onclick={() => change(photo, 'cover')}>Use as cover</button>{/if}
              <button disabled={busy} onclick={() => change(photo, 'delete')}>Delete photo update</button>
            </div>
          {/if}
        </div>
      </div>
      {#if photo.is_cover}<p class="cover">Cover photo</p>{/if}
      {#if photo.health}<p>Health: {healthLabel(photo.health)}</p>{/if}
      {#if photo.note}<p class="note">{photo.note}</p>{/if}
    </article>
  {/each}
</div>
{#if notice}<p class="notice" role={notice.role}>{notice.text}</p>{/if}
<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(18rem, 100%), 1fr)); gap: 1rem .75rem; align-items: start; }
  article { min-width: 0; padding-bottom: 1rem; background: var(--placeholder); border-radius: .75rem; overflow-wrap: anywhere; }
  .photo { display: block; border-radius: .75rem .75rem 0 0; }
  img { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: inherit; background: var(--card); }
  .row { display: flex; align-items: center; gap: .375rem; padding-left: 1rem; }
  h2 { min-width: 0; margin: 0; font-size: .875rem; font-weight: 500; line-height: 1.3; }
  h2 a { display: flex; align-items: center; min-width: 48px; min-height: 48px; padding: .375rem 0; box-sizing: border-box; text-decoration: none; }
  time { white-space: nowrap; }
  article > p { margin: .25rem 1rem 0; }
  .cover { color: var(--muted); font-size: .875rem; font-weight: 500; }
  .note { white-space: pre-wrap; }
  .actions { position: relative; margin-left: auto; }
  /* Covers the page while the menu is open, so a tap outside is a tap on the button and only closes the menu. */
  [aria-expanded=true]::before { content: ''; position: fixed; inset: 0; z-index: 3; cursor: default; }
  .menu { position: absolute; right: .5rem; bottom: 100%; z-index: 4; width: max-content; padding: .5rem 0; background: var(--card); border: 1px solid var(--outline); border-radius: .75rem; }
  .menu button { display: block; width: 100%; border: 0; border-radius: 0; color: var(--text); font-weight: 400; text-align: left; }
  .menu button:focus-visible { outline-offset: -3px; }
  .notice { position: fixed; inset: auto 1rem calc(80px + 1rem + env(safe-area-inset-bottom)); z-index: 2; max-width: 38rem; margin: 0 auto; padding: .875rem 1rem; background: var(--receipt); color: var(--on-receipt); border-radius: .5rem; overflow-wrap: anywhere; }
</style>
