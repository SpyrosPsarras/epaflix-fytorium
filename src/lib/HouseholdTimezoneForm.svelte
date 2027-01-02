<script lang="ts">
  import { onMount } from 'svelte';
  import { invalidateAll } from '$app/navigation';
  let { timezone, timezones }: { timezone: string; timezones: string[] } = $props();
  let selected = $state(''), device = $state('');
  let busy = $state(false), message = $state(''), failure = $state('');
  // Browsers and the server can list different names for one zone.
  const options = $derived([...new Set([...timezones, timezone, ...(device ? [device] : [])])].sort());
  $effect(() => { selected = timezone; });
  onMount(() => { device = Intl.DateTimeFormat().resolvedOptions().timeZone; });
  async function save(event: SubmitEvent) {
    event.preventDefault();
    busy = true; message = failure = '';
    try {
      const response = await fetch('/api/household/timezone', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timezone: selected }) });
      const result = await response.json();
      if (!response.ok) { failure = result.message ?? 'Could not save time zone.'; return; }
      message = 'Time zone saved.';
      await invalidateAll();
    } catch { failure = 'Could not reach Fytorium. Try again.'; }
    finally { busy = false; }
  }
</script>
<section aria-labelledby="household-timezone-title">
  <h2 id="household-timezone-title">Time zone</h2>
  <p>Due dates and reminders use this time zone.</p>
  <form onsubmit={save}>
    <label for="household-timezone">Household time zone</label>
    <select id="household-timezone" bind:value={selected}>
      {#each options as zone (zone)}<option value={zone}>{zone}</option>{/each}
    </select>
    {#if device && device !== selected}<p><button type="button" onclick={() => { selected = device; }}>Use this device's time zone ({device})</button></p>{/if}
    {#if failure}<p role="alert">{failure}</p>{/if}
    {#if message}<p role="status">{message}</p>{/if}
    <button disabled={busy}>{busy ? 'Saving…' : 'Save time zone'}</button>
  </form>
</section>
<style>
  section { background: var(--card); border-radius: .75rem; padding: 1rem; margin: 1rem 0; }
  h2 { margin-top: 0; }
  label { display: block; margin-top: .75rem; }
  select { box-sizing: border-box; width: 100%; padding: .75rem; margin-bottom: .75rem; font: inherit; }
</style>
