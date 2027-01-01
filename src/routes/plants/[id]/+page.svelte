<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import Icon from '$lib/Icon.svelte';
  import Menu from '$lib/Menu.svelte';
  import Thumbnail from '$lib/Thumbnail.svelte';
  import WeatherBanner from '$lib/WeatherBanner.svelte';
  import PhotoUpdateForm from '$lib/PhotoUpdateForm.svelte';
  import PlantRestore from '$lib/PlantRestore.svelte';
  import PhotoUpdates from '$lib/PhotoUpdates.svelte';
  import { healthLabel } from '$lib/photos';
  import type { CareEvent } from '$lib/tasks';
  import { plantLabels, plantBooleans, plantNumbers, plantChoices } from '$lib/plants';
  import { taskTypes } from '$lib/schedule/engine';
  import { careEventLabel, taskPresentation, undoLabel } from '$lib/tasks';
  import { taskRules } from '$lib/schedule/rules';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
  function showValue(value: unknown): string {
    return typeof value === 'object' ? JSON.stringify(value) : String(value).replaceAll('_', ' ');
  }
  const back = $derived(data.plant.status === 'graveyard' ? { href: '/plants/graveyard', label: 'Graveyard' } : { href: '/plants', label: 'Plants' });
  const choices = Object.keys(plantChoices) as (keyof typeof plantChoices)[];
  let busy = $state(false);
  let message = $state('');
  let failure = $state('');
  let bulkRequestId = $state<string>();
  async function handleAll() {
    busy = true; message = ''; failure = '';
    bulkRequestId ??= crypto.randomUUID();
    try {
      const response = await fetch('/api/plants/' + data.plant.id + '/tasks/complete-all', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request_id: bulkRequestId }) });
      const result = await response.json();
      if (!response.ok) { failure = result.message ?? 'Could not handle the tasks.'; return; }
      message = 'Handled ' + result.events.length + ' tasks.';
      bulkRequestId = undefined;
      await invalidateAll();
    } catch { failure = 'Could not reach Fytorium. Try again.'; }
    finally { busy = false; }
  }
  async function undoEvent(event: CareEvent) {
    busy = true; failure = ''; message = '';
    try {
      const response = await fetch(event.batch_id ? '/api/task-batches/' + event.batch_id + '/undo' : '/api/care-events/' + event.id + '/undo', { method: 'POST' });
      if (!response.ok) { failure = (await response.json()).message ?? 'Could not undo the event.'; return; }
      await invalidateAll();
      message = 'Care action undone.';
    } catch { failure = 'Could not reach Fytorium. Try again.'; }
    finally { busy = false; }
  }
</script>
<svelte:head><title>{data.plant.display_name} | Fytorium</title></svelte:head>
{#if data.sitter}
<a href="/">Today</a>
<h1>{data.plant.display_name}</h1>
<p>{data.plant.scientific_name}</p>
<p>{data.plant.cultivar ?? ''}</p>
<p>Care tasks are on <a href="/">Today</a> and <a href="/upcoming">Upcoming</a>.</p>
{:else}
<header>
  <a class="icon-button" href={back.href} aria-label={'Back to ' + back.label}><Icon name="back" /></a>
  <a class="icon-button" href={'/plants/' + data.plant.id + '/settings'} aria-label="Plant settings"><Icon name="edit" /></a>
  <Menu label="More options">
    <a href="/journal">Journal</a>
    {#if data.plant.status === 'active'}<a href={'/plants/' + data.plant.id + '/repot'}>Repot</a>{/if}
  </Menu>
</header>
<a class="cover" href={'/plants/' + data.plant.id + '/updates'} aria-label="Open photo updates">
  <Thumbnail src={data.plant.cover_photo_id ? '/api/photos/' + data.plant.cover_photo_id + '/display' : null} alt={'Cover photo of ' + data.plant.display_name}
    placeholder="No plant photo yet" name={data.plant.display_name} size="100%" />
</a>
<div class="identity">
  <h1>{data.plant.display_name}</h1>
  {#if data.plant.canonical_name.toLowerCase() !== data.plant.display_name.toLowerCase()}<p class="species">{data.plant.canonical_name}</p>{/if}
  {#if data.plant.site_id}<a class="site" href={'/sites/' + data.plant.site_id}><Icon name="place" size={18} />{data.plant.site_name}</a>{/if}
  {#if data.plant.status === 'graveyard'}<p>In the graveyard since {data.plant.graveyard_on}</p>{/if}
</div>
<WeatherBanner report={data.weather} />
{#if data.plant.status === 'graveyard'}<PlantRestore plant={data.plant} sites={data.sites} />{/if}
{#if data.plant.status === 'active'}
<button disabled={busy} onclick={handleAll}>Handle all tasks</button>
<p>Completes only tasks due or late today. Undo on any event uses batch undo to reverse the whole action.</p>
<p><a href={'/plants/' + data.plant.id + '/repot'}>Repot with new pot and soil</a></p>
{/if}
{#if message}<p role="status">{message}</p>{/if}
{#if failure}<p role="alert">{failure}</p>{/if}
<section aria-labelledby="photo-updates-title">
  <h2 id="photo-updates-title">Photo updates</h2>
  <p><a class="link" href={'/plants/' + data.plant.id + '/updates'}>View all updates</a></p>
  <PhotoUpdates updates={data.updates.slice(0, 3)} />
  <h3>Add a photo update</h3>
  <PhotoUpdateForm plantId={data.plant.id} today={data.photoToday} />
</section>
<section aria-labelledby="species-site-title">
  <h2 id="species-site-title">Species and site</h2>
  <p>{data.plant.scientific_name}</p>
  <p><a class="link" href={'/species/' + data.plant.gbif_key}>Species care and names</a></p>
  <p>{data.plant.canonical_name} · {data.plant.rank.toLowerCase()}</p>
  <p>GBIF key: <a class="link" href={'https://www.gbif.org/species/' + data.plant.gbif_key}>{data.plant.gbif_key}</a></p>
  <p>Species data from GBIF, CC BY 4.0</p>
  <p>Site: {data.plant.site_name ?? 'Site deleted'}</p>
  <dl class="pairs"><dt>Nickname</dt><dd>{data.plant.nickname ?? 'Not set'}</dd><dt>Cultivar</dt><dd>{data.plant.cultivar ?? 'Not set'}</dd><dt>Birthday</dt><dd>{data.plant.birthday ?? 'Not set'}</dd></dl>
</section>
{#if data.plant.status === 'active'}
{#each taskTypes as taskType}
  {@const task = data.tasks[taskType]}
  {@const action = taskRules[taskType].action}
  {@const title = taskRules[taskType].label}
  <section aria-labelledby={taskType + '-title'}>
    <h2 id={taskType + '-title'}>{title}</h2>
    {#if task.status === 'due'}
      <p>Next {action}: {task.dueOn}</p>
      <p>Every {task.intervalDays} days</p>
      {#if task.lateDays > 0}<p>{task.lateDays}d late</p>{/if}
    {:else}<p>{title} is not applicable.</p>{/if}
  </section>
{/each}
{#each Object.values(data.tasks.customTasks) as task (task.custom_task_id)}
  <section aria-label={task.name}>
    <h2>{task.name}</h2>
    {#if task.status === 'due'}
      <p>Next {task.name}: {task.dueOn}</p>
      <p>Every {task.intervalDays} days</p>
      {#if task.lateDays > 0}<p>{task.lateDays}d late</p>{/if}
    {/if}
    <details><summary>Based on</summary>{#each task.basedOn as basis}<p>{basis.adjustment} · {showValue(basis.value)} · Source: {basis.source}</p>{/each}</details>
  </section>
{/each}
<section aria-labelledby="based-on-title">
  <h2 id="based-on-title">Based on</h2>
  {#if data.weather.alerts.length}
    <details>
      <summary>Low-temperature alerts</summary>
      {#each data.weather.alerts as alert (alert.id)}
        <p>Forecast minimum: {alert.payload.minC} °C. Applicable hardiness: {alert.payload.thresholdC} °C.</p>
        <p>Hardiness source: {alert.payload.hardiness?.source.replaceAll('_', ' ')} · {alert.payload.hardiness?.value} °C{#if alert.payload.hardiness?.ruleId} · {alert.payload.hardiness.ruleId}{/if}{#if alert.payload.potRuleId} · {alert.payload.potRuleId}{/if}</p>
        {#if alert.payload.hardiness?.ruleId === 'hardiness.usda_uncertain@1'}<p>USDA zone conversion is uncertain. Perenual does not name its hardiness scale.</p>{/if}
      {/each}
    </details>
  {/if}
  <p>Starting estimates, not a substitute for checking the plant. Month factors use the northern hemisphere and the anchor date.</p>
  {#each taskTypes as taskType}
    <details>
      <summary>{taskRules[taskType].label}</summary>
      <dl>
        {#each data.tasks[taskType].basedOn as basis}
          <dt>{basis.input}</dt>
          <dd>
            <p>{showValue(basis.value)}{#if basis.factor !== undefined} · ×{basis.factor}{/if}</p>
            <p>{basis.adjustment}</p>
            <p class="source">Source: {basis.source}{#if basis.ruleId} · {basis.ruleId}{/if}{#if basis.fetchedAt} · Fetched {basis.fetchedAt}{/if}</p>
          </dd>
        {/each}
      </dl>
    </details>
  {/each}
</section>
{/if}
<section aria-labelledby="attributes-title">
  <h2 id="attributes-title">Pot and plant attributes</h2>
  <p>Health: {healthLabel(data.plant.health)}</p>
  <dl class="pairs">
    {#each choices as field}<dt>{plantLabels[field]}</dt><dd>{data.plant[field]?.replaceAll('_', ' ') ?? 'Not set'}</dd>{/each}
    {#each plantNumbers as field}<dt>{plantLabels[field]}</dt><dd>{data.plant[field] ?? 'Not set'}</dd>{/each}
    {#each plantBooleans as field}<dt>{plantLabels[field]}</dt><dd>{data.plant[field] === null ? 'Not set' : data.plant[field] ? 'Yes' : 'No'}</dd>{/each}
  </dl>
</section>
<section aria-labelledby="care-history-title">
  <h2 id="care-history-title">Care history</h2>
  {#each data.speciesChanges as change (change.id)}
    <p><time datetime={change.changed_on}>{change.changed_on}</time> · Species changed from {change.previous_name} to {change.next_name} by {change.by_name}</p>
  {/each}
  {#if data.history.length === 0}<p>No care events yet.</p>{/if}
  <ul>
    {#each data.history as event (event.id)}
      <li class:undone={event.undone_at}>
        <time datetime={event.occurred_on}>{event.occurred_on}</time> · {taskPresentation(event).label}
        <p>{careEventLabel(event.kind)} by {event.by_name}{#if event.undone_at}{' · Undone'}{/if}</p>
        {#if event.batch_id && !event.undone_at}<p>Part of a care batch. Undo reverses the whole batch.</p>{/if}
        {#if !event.undone_at && data.plant.status === 'active'}<button disabled={busy} onclick={() => undoEvent(event)}>{undoLabel(event, data.history)}</button>{/if}
      </li>
    {/each}
  </ul>
</section>
{/if}
<style>
  header { display: flex; align-items: center; min-height: 64px; margin: 0 -.5rem; }
  header > :first-child { margin-right: auto; }
  .cover { display: block; margin: 0 -1rem; text-decoration: none; --ratio: 4 / 3; --radius: 0; --initial: 3.5rem; }
  .identity { overflow-wrap: anywhere; }
  .identity p { margin: .25rem 0; }
  h1 { margin: 1rem 0 0; font-size: 1.75rem; font-weight: 400; line-height: 1.3; }
  .species { color: var(--muted); font-weight: 500; }
  .site { display: inline-flex; align-items: center; gap: .25rem; min-height: 48px; color: inherit; font-size: .875rem; text-decoration: none; }
  .site :global(svg) { flex-shrink: 0; color: var(--muted); }
  .link { display: inline-flex; align-items: center; min-height: 48px; }
  section { background: var(--card); border-radius: 1.5rem; padding: 1rem; margin-top: 1rem; overflow-wrap: anywhere; }
  h2 { margin: 0 0 .5rem; font-size: 1.375rem; font-weight: 400; }
  dt { font-weight: 500; margin-top: .75rem; }
  dd { margin-left: 0; }
  .pairs { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem 1rem; margin-bottom: 0; }
  .pairs dt { margin: 0; color: var(--muted); font-weight: 400; }
  ul { margin: 0; padding: 0; list-style: none; }
  li { padding: .75rem 0; border-top: 1px solid var(--divider); }
  li p { margin: .25rem 0; }
  li button { border: 0; padding: .5rem 0; }
  time { color: var(--primary); font-weight: 500; }
  .undone, .source { color: var(--muted); }
  summary { cursor: pointer; font-weight: 500; padding: .75rem 0; }
  dd p { margin: .25rem 0; }
  details { border-top: 1px solid var(--divider); }
</style>
