<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon, { type IconName } from '$lib/Icon.svelte';
  import type { TaskActions } from '$lib/task-actions.svelte';
  import { batchScope, lateLabel, postponedLabel, taskKey, taskPresentation, type ListedTask } from '$lib/tasks';
  // label follows detail and is never cut. icon replaces the plant's photo. more turns the name into a button that opens these extra controls; without it the name links to the plant.
  let { row, today, actions, title = row.plant_name, detail, label = null, icon, more }: {
    row: ListedTask; today: string; actions: TaskActions; title?: string; detail: string | null; label?: string | null; icon?: IconName; more?: Snippet;
  } = $props();
  const id = $props.id();
  let open = $state(false);
  let failedPhoto = $state<string | null>(null);
  const rules = $derived(taskPresentation(row));
  const done = $derived(actions.result(row));
  const event = $derived(done?.event);
  const task = $derived(done?.task ?? row);
  const busy = $derived(actions.locked(row));
  const late = $derived(!event && row.status === 'due' ? row.lateDays : 0);
  const batch = $derived(event?.batch_id ? batchScope(event, row.plant_name, row.custom_task_name ?? null) : null);
  const undoName = $derived(batch ? 'Undo all ' + batch.count : 'Undo');
  const text = $derived(batch?.text ?? detail);
  const postponed = $derived(event && event.kind !== 'completed'
    ? { icon: event.kind === 'snoozed' ? 'snooze' as const : 'skip' as const, words: postponedLabel(event.kind, row.postponed_until ?? event.postponed_until ?? (task.status === 'due' ? task.dueOn : null)).split(' ') } : null);
  const article = (target: EventTarget) => (target as Element).closest('article');
</script>
<article data-task-type={taskKey(row)} aria-label={rules.label + ' for ' + row.plant_name} aria-busy={actions.saving(row)}>
  <div class="main">
    <div class="photo">
      <span aria-hidden="true">
        {#if icon}<Icon name={icon} size={28} />
        {:else if row.cover_photo_id && row.cover_photo_id !== failedPhoto}<img src={'/api/photos/' + row.cover_photo_id + '/thumb'} alt="" width="56" height="56" loading="lazy" onerror={() => failedPhoto = row.cover_photo_id ?? null} />
        {:else}{[...row.plant_name][0]?.toUpperCase()}{/if}
      </span>
      {#if late > 0}<strong>{lateLabel(late)}</strong>{/if}
    </div>
    <div class="text">
      {#if more}<h3><button class="name" aria-expanded={open} aria-controls={id} onclick={() => open = !open}>{title}</button></h3>
      {:else}<a class="name" href={'/plants/' + row.plant_id}>{title}</a>{/if}
      {#if text || postponed || label}
        <p class="line">
          {#if text}<span class="site">{text}{postponed || label ? ' · ' : ''}</span>{/if}
          {#if label && !event}<span class="until">{label}</span>{/if}
          {#if postponed}
            <span class="until" role={more ? undefined : 'status'}><Icon name={postponed.icon} size={18} /><span class:visually-hidden={postponed.words.length > 1}>{postponed.words[0]}</span>{' ' + postponed.words.slice(1).join(' ')}</span>
          {/if}
        </p>
      {/if}
      <!-- Sighted people read this from the card, the day heading and the check. The plant page shows it in its rows. -->
      {#if !more && !postponed}
        {#if event}<span class="visually-hidden" role="status">Done{#if task.status === 'due'}{` · Next ${rules.action}: ${task.dueOn}`}{/if}</span>
        {:else if task.status === 'due' && !late}<span class="visually-hidden">{task.dueOn === today ? 'Due today' : 'Due ' + task.dueOn}</span>{/if}
      {/if}
    </div>
  </div>
  {#if !event && task.status === 'due' && task.dueOn <= today}
    <button class="icon-button tint" disabled={busy} aria-label="Snooze 2 days" onclick={tap => actions.act(row, 'snooze', article(tap.currentTarget))}><Icon name="snooze" /></button>
  {:else}<span></span>{/if}
  {#if event && !event.can_undo}
    {#if postponed}<span></span>{:else}<span class="icon-button check filled" role="img" aria-label="Done"><Icon name="check" /></span>{/if}
  {:else if event || task.status === 'due'}
    <!-- One button for every state, so keyboard focus stays on it. -->
    <button class={['icon-button', postponed ? 'tint' : 'check', { filled: event && !postponed }]} disabled={busy} aria-label={event ? undoName : 'Done'}
      onclick={tap => event ? actions.undo(event, row.plant_name, article(tap.currentTarget)) : actions.act(row, 'complete', article(tap.currentTarget))}>
      {#if event}<Icon name={postponed ? 'undo' : 'check'} />{/if}
    </button>
  {/if}
  {#if more}<div {id} class="more" hidden={!open}>{@render more()}</div>{/if}
</article>
<style>
  article { display: grid; grid-template-columns: minmax(0, 1fr) 48px 48px; align-items: center; padding: .75rem; }
  .main { position: relative; display: flex; align-items: center; gap: .75rem; min-width: 0; min-height: 62px; }
  .photo { position: relative; flex: none; width: 56px; height: 62px; }
  .photo > span { display: grid; place-items: center; width: 56px; height: 56px; overflow: hidden; border-radius: 50%; background: var(--selected); color: var(--on-selected); font-size: 1.375rem; }
  img { display: block; width: 100%; height: 100%; object-fit: cover; }
  strong { position: absolute; bottom: 0; left: 50%; transform: translateX(-50%); padding: 2px 6px; border-radius: 1rem; background: var(--error); color: var(--on-error); font-size: .6875rem; font-weight: 500; line-height: 16px; white-space: nowrap; }
  .text { flex: 1; min-width: 0; }
  h3 { margin: 0; font: inherit; }
  .name { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; min-height: 0; padding: 0; border: 0; border-radius: 0; color: var(--text); font-size: 1.125rem; font-weight: 500; line-height: 1.35; text-align: left; text-decoration: none; overflow-wrap: anywhere; }
  /* The whole photo and text area opens the plant or the extra controls. */
  .name::after { content: ''; position: absolute; inset: 0; border-radius: .5rem; }
  .name:focus-visible { outline: none; }
  .name:focus-visible::after { outline: 3px solid var(--primary); outline-offset: 2px; }
  /* One line high. When the site and the date do not fit together, the date wraps into view and the site out of it. */
  .line { display: flex; flex-wrap: wrap-reverse; align-content: flex-end; height: 1.45em; overflow: hidden; margin: 0; color: var(--muted); font-size: .875rem; line-height: 1.45; white-space: nowrap; }
  .site { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
  .until { position: relative; display: flex; align-items: center; gap: .25rem; }
  .tint { color: var(--primary); }
  .check { border: 2px solid var(--primary); color: var(--on-primary); }
  .filled { background: var(--primary); }
  [aria-busy=true] .check:not(.filled) { border-top-color: transparent; animation: turn 1s linear infinite; }
  @keyframes turn { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) { [aria-busy=true] .check { animation: none !important; } }
  .more { grid-column: 1 / -1; padding-left: calc(56px + .75rem); overflow-wrap: anywhere; }
</style>
