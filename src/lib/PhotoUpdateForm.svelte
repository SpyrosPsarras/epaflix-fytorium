<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import Icon from '$lib/Icon.svelte';
  import { healthValues, healthLabel } from '$lib/photos';
  let { plantId, today }: { plantId: string; today: string } = $props();
  let busy = $state(false);
  let failure = $state('');
  let added = $state(false);
  let photo = $state<File | undefined>();
  let preview = $state('');
  $effect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    preview = url;
    return () => { preview = ''; URL.revokeObjectURL(url); };
  });
  function choosePhoto(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (input.files?.[0]) { photo = input.files[0]; failure = ''; added = false; }
    input.value = '';
  }
  async function upload(event: SubmitEvent) {
    event.preventDefault();
    const element = event.currentTarget as HTMLFormElement;
    const form = new FormData(element);
    const file = photo;
    failure = ''; added = false;
    if (!(file instanceof File) || !file.size) { failure = 'Choose a photo first.'; return; }
    if (file.size > 15 * 1024 * 1024) { failure = 'Photos must be at most 15 MB.'; return; }
    form.set('photo', file);
    busy = true;
    try {
      const response = await fetch('/api/plants/' + plantId + '/photos', { method: 'POST', body: form });
      if (!response.ok) { failure = (await response.json()).message ?? 'Could not upload the photo. Try again.'; return; }
      element.reset();
      photo = undefined;
      added = true;
      await invalidateAll();
    } catch { failure = 'Could not reach Fytorium. Try again.'; }
    finally { busy = false; }
  }
</script>
<form onsubmit={upload}>
  {#if preview}<img src={preview} alt="Chosen plant update" />{/if}
  <div class="sources" class:chosen={preview}>
    <input class="visually-hidden" id="photo-camera" type="file" accept="image/*" capture="environment" onchange={choosePhoto} disabled={busy} />
    <label for="photo-camera"><Icon name="camera" />Take photo</label>
    <input class="visually-hidden" id="photo" type="file" accept="image/*" onchange={choosePhoto} disabled={busy} />
    <label for="photo"><Icon name="photos" />Choose photo</label>
  </div>
  {#if photo}<button type="button" disabled={busy} onclick={() => { photo = undefined; }}>Remove</button>{/if}
  <p class="hint">Up to 15 MB. Location and camera metadata are removed.</p>
  <label for="taken-on">Taken on</label>
  <input id="taken-on" name="taken_on" type="date" defaultValue={today} max={today} required disabled={busy} />
  <label for="photo-health">Photo health</label>
  <select id="photo-health" name="health" disabled={busy}>
    <option value="">Not set</option>
    {#each healthValues as health}<option value={health}>{healthLabel(health)}</option>{/each}
  </select>
  <label for="photo-note">Note</label>
  <textarea id="photo-note" name="note" maxlength="5000" rows="3" disabled={busy}></textarea>
  <button class="submit" disabled={busy}>{busy ? 'Uploading…' : 'Add photo update'}</button>
  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  {#if added}<p role="status">Photo update added.</p>{/if}
</form>
<style>
  img { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; margin-bottom: .75rem; border-radius: .75rem; background: var(--placeholder); }
  .sources { position: relative; display: grid; grid-template-columns: 1fr 1fr; gap: .75rem; }
  .sources label { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .5rem; min-height: 96px; margin: 0; padding: .5rem; box-sizing: border-box; border: 1px solid var(--outline); border-radius: .75rem; text-align: center; cursor: pointer; }
  .chosen label { flex-direction: row; min-height: 48px; border-radius: 1.5rem; color: var(--primary); font-weight: 500; }
  .sources input:focus-visible + label { outline: 3px solid var(--primary); outline-offset: 2px; }
  .sources input:disabled + label { cursor: default; opacity: .5; }
  label { display: block; margin: 1rem 0 .25rem; }
  input:not([type=file]), select, textarea { box-sizing: border-box; width: 100%; min-width: 0; min-height: 48px; font: inherit; padding: .75rem; }
  button { margin-top: .75rem; }
  .submit { margin-top: 1rem; border-color: var(--primary); background: var(--primary); color: var(--on-primary); }
  .hint { color: var(--muted); font-size: .875rem; }
  .error { color: var(--error); }
</style>
