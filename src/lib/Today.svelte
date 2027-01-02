<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '$lib/Icon.svelte';
  import Receipt from '$lib/Receipt.svelte';
  import TaskRow from '$lib/TaskRow.svelte';
  import TopBar from '$lib/TopBar.svelte';
  import { occurrence, taskActions } from '$lib/task-actions.svelte';
  import { careEventLabel, dayLabel, taskPresentation, type ListedTask, type TaskList, type TaskViewSettings } from '$lib/tasks';
  // children show between the top bar and the Today/Upcoming switch. next names the first task after an empty day.
  let { list, role, noPlants = false, next = null, children }: {
    list: TaskList; role: 'owner' | 'family' | 'sitter'; noPlants?: boolean; next?: string | null; children?: Snippet;
  } = $props();
  const actions = taskActions(() => list.sections.flatMap(section => section.tasks));
  const editor = $derived(role !== 'sitter');
  const upcoming = $derived(list.view === 'upcoming');
  const sort = $derived(list.settings.sort);
  const sections = $derived(list.sections.filter(section => section.tasks.length));
  const filter = $derived(list.settings.filter === 'all' ? '' : list.settings.filter + ' ');
  const viewLabels = $derived([
    { all: null, indoor: 'Indoor', outdoor: 'Outdoor' }[list.settings.filter],
    { task: null, plant: 'Sorted by plant', site: 'Sorted by site' }[sort],
    list.settings.show_completed ? "Showing others' completed" : null,
  ].filter(label => label !== null));
  let dialog = $state<HTMLDialogElement>();
  let opened = $state(0);
  let saving = $state(false);
  let viewError = $state('');
  // A card's heading names its care type, plant or site, so its rows do not repeat it.
  const detail = (row: ListedTask) => sort === 'site' ? taskPresentation(row).label : row.site_name;
  const pendingLabel = (row: ListedTask) => row.postponed && (upcoming || sort !== 'task') ? careEventLabel(row.postponed) : null;
  function openView() {
    viewError = '';
    opened++;
    dialog?.showModal();
  }
  async function saveView(settings: TaskViewSettings) {
    saving = true; viewError = '';
    try {
      const response = await fetch('/api/tasks/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(settings) });
      if (!response.ok) throw new Error('Could not save the task view.');
      dialog?.close();
      await actions.reload();
      actions.show({ text: 'Task view saved.' });
    } catch (cause) {
      const text = cause instanceof Error && !(cause instanceof TypeError) ? cause.message : 'Could not reach Fytorium. Try again.';
      // Without the dialog, such as after Reset, the receipt says it.
      if (dialog?.open) viewError = text;
      else actions.show({ text, failed: true });
    } finally { saving = false; }
  }
  function submitView(event: SubmitEvent) {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    void saveView({ sort: form.get('sort'), filter: form.get('filter'), show_completed: form.has('show_completed') } as TaskViewSettings);
  }
</script>
<TopBar title={upcoming ? 'Upcoming' : 'Today'}>
  {#snippet actions()}
    {#if editor}
      {#if !noPlants}<button class="icon-button" aria-label="Task view" onclick={openView}><Icon name="tune" /></button>{/if}
      <a class="icon-button" href="/plants/new" aria-label="Add plant"><Icon name="add" /></a>
    {/if}
  {/snippet}
</TopBar>
{@render children?.()}
<div id="today" class="list">
  {#if noPlants}
    <div class="empty">
      <Icon name="plants" size={64} />
      <h2>{editor ? 'Add your first plant' : 'Nothing is shared with you yet'}</h2>
      {#if editor}<a class="button primary" href="/plants/new">Add plant</a>{:else}<p>Ask the household owner to share plants.</p>{/if}
      {#if role === 'owner'}<a class="button plain" href="/import">Import from Planta</a>{/if}
    </div>
  {:else}
    <nav aria-label="Task lists"><a href="/" aria-current={upcoming ? undefined : 'page'}>Today</a><a href="/upcoming" aria-current={upcoming ? 'page' : undefined}>Upcoming</a></nav>
    {#if editor && viewLabels.length}
      <div class="view">{#each viewLabels as label}<span>{label}</span>{/each}<button class="plain" disabled={saving} onclick={() => saveView({ sort: 'task', filter: 'all', show_completed: false })}>Reset</button></div>
    {/if}
    {#if sections.length === 0}
      <div class="empty">
        <Icon name="plants" size={64} />
        <h2>{upcoming ? `No upcoming ${filter}tasks` : filter ? `No ${filter}tasks today` : 'Nothing to do today'}</h2>
        {#if next}<p>{next}</p>{/if}
      </div>
    {/if}
    {#each sections as section, index (section.key)}
      {@const due = section.tasks.some(row => !actions.result(row) && row.status === 'due' && row.dueOn <= list.today)}
      {@const results = section.tasks.flatMap(row => actions.result(row) ?? [])}
      {#if section.day && section.day !== sections[index - 1]?.day}<h2 class="day">{dayLabel(section.day, list.today)}</h2>{/if}
      <section class="card">
        <svelte:element this={section.day ? 'h3' : 'h2'} class="heading" id={'card-' + index}>{section.label}</svelte:element>
        {#each section.tasks as row (occurrence(row))}
          <TaskRow {row} today={list.today} {actions} title={sort === 'plant' ? taskPresentation(row).label : row.plant_name} detail={detail(row)} label={pendingLabel(row)} />
        {/each}
        <!-- A handled card keeps the button's place, so the rows below do not move under the next tap. -->
        {#if editor && !upcoming && sort === 'task' && (due || results.length)}
          <button class="all" aria-describedby={'card-' + index} disabled={!due || actions.working} onclick={tap => actions.handleAll('/api/tasks/' + section.key + '/complete-all', { customTaskName: section.label }, tap.currentTarget)}>
            {due ? 'Handle all tasks' : results.some(done => done.event.kind === 'completed') ? 'All done' : 'Nothing due today'}
          </button>
        {/if}
      </section>
    {/each}
  {/if}
</div>
{#if editor}
  <dialog bind:this={dialog} aria-labelledby="task-view-title">
    <h2 id="task-view-title">Task view</h2>
    <!-- Each opening starts from the saved view, not from choices left unsaved before. -->
    {#key opened}
      <form onsubmit={submitView}>
        <label for="task-sort">Sort tasks</label><select id="task-sort" name="sort" value={sort}><option value="task">Task type</option><option value="plant">Plant</option><option value="site">Site</option></select>
        <label for="task-filter">Filter location</label><select id="task-filter" name="filter" value={list.settings.filter}><option value="all">All</option><option value="indoor">Indoor</option><option value="outdoor">Outdoor</option></select>
        <label class="check"><input name="show_completed" type="checkbox" checked={list.settings.show_completed} /> Show others' completed tasks</label>
        {#if viewError}<p role="alert">{viewError}</p>{/if}
        <div class="buttons"><button type="button" class="plain" onclick={() => dialog?.close()}>Cancel</button><button class="primary" disabled={saving}>Save task view</button></div>
      </form>
    {/key}
  </dialog>
{/if}
<Receipt {actions} />
<style>
  /* The space at the end lets the last row scroll clear of a receipt. */
  .list { display: flex; flex-direction: column; gap: 1rem; padding-bottom: 5rem; }
  nav { display: flex; padding: 4px; border-radius: 2rem; background: var(--placeholder); }
  nav a { flex: 1; min-height: 48px; align-content: center; border-radius: 1.5rem; color: var(--text); font-size: .875rem; font-weight: 500; text-align: center; text-decoration: none; }
  nav a[aria-current] { background: var(--primary); color: var(--on-primary); }
  .view { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
  .view span { padding: .375rem .75rem; border-radius: .5rem; background: var(--selected); color: var(--on-selected); font-size: .875rem; font-weight: 500; }
  .day { margin: .5rem 0 0; font-size: 1.5rem; }
  .card { display: flex; flex-direction: column; border-radius: 1.5rem; background: var(--card); }
  .heading { margin: 0; padding: 1rem 1.25rem; font-size: 1.5rem; line-height: 1.33; overflow-wrap: anywhere; }
  h3.heading { font-size: 1.375rem; }
  .all { align-self: center; margin: .75rem 0 1rem; border: 0; background: var(--selected); color: var(--on-selected); font-size: .875rem; }
  .empty { display: flex; flex-direction: column; align-items: center; gap: 1rem; padding: 2rem 0; color: var(--primary); text-align: center; }
  .empty h2, .empty p { margin: 0; color: var(--text); }
  .empty h2 { font-size: 1.5rem; font-weight: 400; }
  a.button { box-sizing: border-box; align-content: center; text-decoration: none; }
  .primary { border: 0; background: var(--primary); color: var(--on-primary); }
  .plain { border: 0; }
  dialog { box-sizing: border-box; width: min(100% - 2rem, 26rem); padding: 1.5rem; border: 0; border-radius: 1.5rem; background: var(--card); color: var(--text); }
  dialog::backdrop { background: var(--text); opacity: .5; }
  @media (prefers-color-scheme: dark) { dialog::backdrop { background: var(--background); opacity: .7; } }
  dialog h2 { margin: 0 0 1rem; font-size: 1.375rem; font-weight: 400; }
  form { display: grid; gap: .5rem; }
  select { min-height: 48px; margin-bottom: .5rem; padding: 0 .75rem; font: inherit; }
  .check { display: flex; align-items: center; gap: .75rem; min-height: 48px; }
  .check input { width: 20px; height: 20px; }
  .buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .5rem; }
  [role=alert] { margin: 0; color: var(--error); }
</style>
