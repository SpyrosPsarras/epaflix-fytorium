<script lang="ts">
  import TopBar from '$lib/TopBar.svelte';
  import { invalidateAll } from '$app/navigation';
  import FeedSettings from '$lib/FeedSettings.svelte';
  import { iosMode, type IosMode } from '$lib/ios';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
  let reminderTime = $state('09:00');
  let reminders = $state(false);
  let weather = $state(false);
  let completions = $state(false);
  let busy = $state(false);
  let message = $state('');
  let failure = $state('');
  let ios = $state<IosMode>(null);
  let webPush = $state(true);
  $effect(() => {
    ios = iosMode(navigator);
    webPush = 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
  });
  $effect(() => {
    reminderTime = data.settings.reminder_time;
    reminders = data.settings.reminders_enabled;
    weather = data.settings.weather_alerts_enabled;
    completions = data.settings.completion_notices_enabled;
  });
  async function call(path: string, method = 'POST', body?: unknown) {
    const response = await fetch('/api/notifications/' + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.message ?? 'Could not update notifications');
    }
    return response.status === 204 ? null : response.json();
  }
  async function act(action: () => Promise<void>) {
    busy = true;
    message = failure = '';
    try { await action(); }
    catch (cause) { failure = cause instanceof Error ? cause.message : 'Could not reach Fytorium. Try again.'; }
    finally { busy = false; }
  }
  function enable() {
    // Permission is requested only inside this button's click, never on page load.
    return act(async () => {
      if (!webPush) throw new Error('This browser does not support Web Push. Use HTTPS and a supported browser.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notifications were not allowed. Change this site’s browser permission to try again.');
      const { publicKey } = await call('key', 'GET');
      const applicationServerKey = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0));
      const worker = await navigator.serviceWorker.ready;
      const subscription = await worker.pushManager.getSubscription() ?? await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      await call('subscriptions', 'POST', subscription.toJSON());
      await invalidateAll();
      message = 'Notifications enabled on this device.';
    });
  }
  function save(event: SubmitEvent) {
    event.preventDefault();
    return act(async () => {
      await call('settings', 'PUT', { reminder_time: reminderTime, reminders_enabled: reminders, weather_alerts_enabled: weather, completion_notices_enabled: completions });
      await invalidateAll();
      message = 'Notification settings saved.';
    });
  }
  function remove(id: string) {
    return act(async () => {
      await call('subscriptions/' + id, 'DELETE');
      await invalidateAll();
      message = 'Device removed.';
    });
  }
  function switchDevice(id: string, enabled: boolean) {
    return act(async () => { await call('subscriptions/' + id, 'PATCH', { enabled }); await invalidateAll(); });
  }
  function sendTest() {
    return act(async () => {
      const result = await call('test');
      if (!result.sent) throw new Error('No device received the test. Enable notifications or try again later.');
      await invalidateAll();
      message = 'Test notification sent.';
    });
  }
</script>
<svelte:head><title>Notifications | Fytorium</title></svelte:head>
<TopBar title="Notifications" back={{ href: '/more', label: 'More' }} />
<p>These choices are yours. Enable each device separately.</p>
<section>
  <h2>Android app</h2>
  <p><a href="https://github.com/SpyrosPsarras/fytorium/releases">Get the Android app</a></p>
  <p><a href="https://github.com/SpyrosPsarras/fytorium/blob/main/android/README.md#obtainium">Set up Obtainium</a> for automatic updates.</p>
</section>
{#if data.feedSettings}<FeedSettings settings={data.feedSettings} />{/if}
{#if !data.configured}<p role="alert">The owner must configure VAPID before enabling notifications.</p>{/if}
<section>
  <h2>Reminders and alerts</h2>
  <form onsubmit={save}>
    <label><input type="checkbox" bind:checked={reminders} /> Daily reminders</label>
    <label>Reminder time <input type="time" required bind:value={reminderTime} /></label>
    <p>Time zone: {data.timezone}. Empty days send nothing. Today's reminder replaces the previous one.</p>
    {#if !data.sitter}<label><input type="checkbox" bind:checked={weather} /> Weather alerts</label>{/if}
    <label><input type="checkbox" bind:checked={completions} /> Task completed by someone else</label>
    <button disabled={busy}>Save notification settings</button>
  </form>
</section>
<section>
  <h2>Devices</h2>
  {#if ios === 'tab'}
    <p>On iPhone and iPad, notifications work only when you open Fytorium from the home screen.</p>
    <ol>
      <li>Open this page in Safari.</li>
      <li>Tap Share, then Add to Home Screen.</li>
      <li>Open Fytorium from the new icon and come back to this page.</li>
    </ol>
    <p>Notifications need iOS 16.4 or later.</p>
  {:else if ios === 'home-screen' && !webPush}
    <p>Notifications need iOS 16.4 or later. Update iOS, then open Fytorium from the home screen again.</p>
  {:else}
    <button disabled={busy || !data.configured} onclick={enable}>Enable notifications on this device</button>
  {/if}
  <button disabled={busy || !data.configured || !data.devices.length} onclick={sendTest}>Send test notification</button>
  {#if !data.devices.length}<p>No devices enabled.</p>{/if}
  <ul>
    {#each data.devices as device (device.id)}
      <li><span>{device.label} ({device.transport === 'fcm' ? 'Android app' : 'Browser'})</span><label><input type="checkbox" checked={device.enabled} disabled={busy} onchange={() => switchDevice(device.id, !device.enabled)} aria-label={'Enable ' + device.label} /> Enabled</label><button disabled={busy} aria-label={'Remove ' + device.label} onclick={() => remove(device.id)}>Remove</button></li>
    {/each}
  </ul>
</section>
{#if failure}<p role="alert">{failure}</p>{/if}
{#if message}<p role="status">{message}</p>{/if}
<style>
  section { background: var(--card); border-radius: .75rem; padding: 1rem; margin: 1rem 0; }
  label { display: flex; align-items: center; gap: .5rem; margin: .75rem 0; }
  input[type=checkbox] { width: auto; }
  input[type=time] { width: 8rem; }
  ul li { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin: 1rem 0; }
  ul li span { overflow-wrap: anywhere; flex: 1; min-width: 0; }
  ul { padding: 0; }
</style>
