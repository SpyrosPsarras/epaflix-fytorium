<script lang="ts">
  import Receipt from '$lib/Receipt.svelte';
  import TaskRow from '$lib/TaskRow.svelte';
  import { taskTypes } from '$lib/schedule/engine';
  import { taskActions } from '$lib/task-actions.svelte';
  import { careStatus, daysBetween, taskKey, taskPresentation, type CareEvent, type ListedTask, type PlantSchedule } from '$lib/tasks';
  // events are today's care of this plant that is not undone, newest first.
  let { plant, today, schedule, events, sitter = false }: {
    plant: { id: string; display_name: string }; today: string; schedule: PlantSchedule; events: CareEvent[]; sitter?: boolean;
  } = $props();
  const tasks = $derived<ListedTask[]>([
    ...taskTypes.map(type => ({ ...schedule[type], task_type: type, custom_task_id: null, custom_task_name: null })),
    ...Object.values(schedule.customTasks).map(task => ({ ...task, task_type: null, custom_task_name: task.name })),
  ].map(task => ({ ...task, plant_id: plant.id, plant_name: plant.display_name, site_name: '', completed_event: events.find(event => taskKey(event) === taskKey(task)) })));
  const rows = $derived(tasks.filter(row => row.status === 'due' || row.completed_event));
  const unneeded = $derived(tasks.filter(row => !rows.includes(row)).map(row => taskPresentation(row).label));
  const actions = taskActions(() => rows, true);
  const due = $derived(rows.some(row => !actions.result(row) && row.status === 'due' && row.dueOn <= today));
  // Care done early for a later date does not make today done.
  const completed = $derived(rows.some(row => { const event = actions.result(row)?.event; return event?.kind === 'completed' && (event.due_on ?? today) <= today; }));
  function status(row: ListedTask) {
    const event = actions.result(row)?.event;
    return event ? event.kind === 'completed' ? 'Done today' : null : careStatus(row, today);
  }
</script>
<section aria-labelledby="care-title">
  <h2 id="care-title">Care</h2>
  {#if rows.length === 0}<p>No care tasks yet.</p>
  {:else}
    <div class="card">
      {#each rows as row (taskKey(row))}
        {@const { label, action } = taskPresentation(row)}
        {@const done = actions.result(row)}
        {@const task = done?.task ?? row}
        <section aria-label={label}>
          <TaskRow {row} {today} {actions} title={label} detail={status(row)} icon={row.task_type ?? 'task'}>
            {#snippet more()}
              {#if task.status === 'due'}
                <p>Next {action}: {task.dueOn}</p>
                <p>Every {task.intervalDays} days</p>
              {/if}
              {#if !row.task_type && task.basedOn.length}
                <details><summary>Based on</summary>{#each task.basedOn as basis}<p>{basis.adjustment} · {typeof basis.value === 'object' ? JSON.stringify(basis.value) : String(basis.value).replaceAll('_', ' ')} · Source: {basis.source}</p>{/each}</details>
              {/if}
              {#if !done && row.status === 'due'}
                <div class="extra">
                  <!-- A skip moves the task to today plus its interval, which changes nothing when it is due then already. -->
                  {#if daysBetween(today, row.dueOn) !== row.intervalDays}<button disabled={actions.locked(row)} onclick={tap => actions.act(row, 'skip', tap.currentTarget.closest('article'))}>Skip</button>{/if}
                  {#if !sitter && row.task_type === 'repot'}<a class="button" href={'/plants/' + plant.id + '/repot'}>Repot with new pot and soil</a>{/if}
                </div>
              {/if}
            {/snippet}
          </TaskRow>
        </section>
      {/each}
      {#if !sitter && (due || rows.some(row => actions.result(row)))}
        <button class="all" disabled={!due || actions.working} onclick={tap => actions.handleAll('/api/plants/' + plant.id + '/tasks/complete-all', { plantName: plant.display_name }, tap.currentTarget)}>{due ? 'Handle all tasks' : completed ? 'All done' : 'Nothing due today'}</button>
      {/if}
    </div>
  {/if}
  {#if unneeded.length}<p class="muted">Not needed now: {unneeded.join(', ')}</p>{/if}
</section>
<Receipt {actions} />
<style>
  h2 { margin: 1.5rem 0 .5rem; font-size: 1.375rem; font-weight: 400; }
  .card { display: flex; flex-direction: column; border-radius: 1.5rem; background: var(--card); }
  p { margin: .25rem 0; }
  .muted { margin-top: .75rem; color: var(--muted); font-size: .875rem; }
  summary { min-height: 48px; align-content: center; cursor: pointer; font-weight: 500; }
  .extra { display: flex; flex-wrap: wrap; gap: 0 1.5rem; }
  .extra :is(a, button) { box-sizing: border-box; min-width: 48px; padding: .5rem 0; border: 0; align-content: center; text-align: left; text-decoration: none; }
  .all { align-self: center; margin: .75rem 0 1rem; border: 0; background: var(--selected); color: var(--on-selected); font-size: .875rem; }
</style>
