import { invalidateAll } from '$app/navigation';
import { navigating } from '$app/state';
import { receiptText, taskKey, undoneText, type CareEvent, type ListedTask } from '$lib/tasks';
import type { Task } from '$lib/schedule/engine';

// undo is the event, and with it the whole batch, that the receipt's Undo reverses.
export type Receipt = { text: string; failed?: boolean; undo?: CareEvent; plantName?: string };

export const occurrence = (row: ListedTask) => row.completed_event?.id ?? [row.plant_id, taskKey(row), row.status === 'due' ? row.dueOn : '', row.postponed].join(':');
const undoKey = (event: CareEvent) => event.batch_id ?? event.id;

async function post(url: string, body?: object) {
  let response: Response, result;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    result = await response.json();
  } catch { throw new Error('Could not reach Fytorium. Try again.'); }
  if (!response.ok) throw new Error(result.message ?? 'Could not update the task. Try again.');
  return result;
}

// The care actions of Today, Upcoming and the plant page. reloadAlways is for a page that also shows the history.
export function taskActions(rows: () => ListedTask[], reloadAlways = false) {
  // A result patches only the row acted on. Every load of the list starts again from the server's rows.
  let results = $derived.by(() => {
    void rows();
    return {} as Record<string, { event: CareEvent; task: Task }>;
  });
  const requestIds: Record<string, string> = {};
  let busy = $state<Record<string, boolean>>({});
  let receipt = $state.raw<Receipt | null>(null);

  // invalidateAll aborts a navigation in flight, such as a plant link tapped right after Undo, so it runs once navigations settle.
  function reload(settled: Promise<void> | null = null): Promise<void> {
    const pending = navigating.complete;
    if (!pending || pending === settled) return invalidateAll();
    return pending.catch(() => {}).then(() => reload(pending));
  }
  function result(row: ListedTask) {
    return row.completed_event ? { event: row.completed_event, task: row as Task } : results[occurrence(row)];
  }
  const fertilizing = (row: ListedTask) => row.plant_id + ':linked-water';
  function locked(row: ListedTask) {
    const done = result(row);
    return !!(busy.all || busy[occurrence(row)] || (done ? busy[undoKey(done.event)] : row.task_type === 'water' && busy[fertilizing(row)]));
  }
  function show(next: Receipt, at?: Element | null) {
    receipt = next;
    // Receipt.svelte sets the scroll padding that moves the row out from under it.
    at?.scrollIntoView({ block: 'nearest' });
  }
  async function run(keys: string[], at: Element | null | undefined, work: () => Promise<void>) {
    for (const key of keys) busy[key] = true;
    try { await work(); }
    catch (cause) { show({ text: cause instanceof Error ? cause.message : 'Could not update the task. Try again.', failed: true }, at); }
    finally { for (const key of keys) delete busy[key]; }
  }

  async function act(row: ListedTask, action: 'complete' | 'snooze' | 'skip', at?: Element | null) {
    if (locked(row)) return;
    const id = occurrence(row);
    const request = id + ':' + action;
    const fertilize = row.task_type === 'fertilize' && action === 'complete';
    requestIds[request] ??= crypto.randomUUID();
    // Liquid fertilizing also waters, so the plant's Water row waits for the reload that shows it.
    await run(fertilize ? [id, fertilizing(row)] : [id], at, async () => {
      const saved = await post('/api/plants/' + row.plant_id + '/tasks/' + taskKey(row) + '/' + action, { request_id: requestIds[request] });
      delete requestIds[request];
      const event: CareEvent = { ...saved.event, custom_task_name: row.custom_task_name };
      results = { ...results, [id]: { event, task: saved.task } };
      show({ text: receiptText(event, row.plant_name, saved.linked_events.length > 0), undo: event.can_undo ? event : undefined, plantName: row.plant_name }, at);
      if (fertilize || reloadAlways) await reload();
    });
  }
  async function undo(event: CareEvent, plantName: string, at?: Element | null) {
    const key = undoKey(event);
    if (busy.all || busy[key]) return;
    // The row turns pending before the reload lands, so it stays busy under its own key too.
    const shown = rows().filter(row => { const done = result(row); return done && undoKey(done.event) === key; }).map(occurrence);
    await run([key, ...shown], at, async () => {
      const undone = await post(event.batch_id ? '/api/task-batches/' + event.batch_id + '/undo' : '/api/care-events/' + event.id + '/undo');
      results = Object.fromEntries(Object.entries(results).filter(([, done]) => undoKey(done.event) !== key));
      // A kept id of an action whose answer was lost would replay the action undone here instead of doing it again.
      for (const [request, id] of Object.entries(requestIds)) if (id === event.request_id || id === event.batch_id) delete requestIds[request];
      show({ text: undoneText(event, plantName, undone.restored.length) }, at);
      await reload();
    });
  }
  // One batch of the server: a care type across plants, or every due task of one plant.
  async function handleAll(url: string, { plantName = '', customTaskName = null }: { plantName?: string; customTaskName?: string | null }, at?: Element | null) {
    if (Object.keys(busy).length) return;
    requestIds[url] ??= crypto.randomUUID();
    await run(['all'], at, async () => {
      const { events } = await post(url, { request_id: requestIds[url] });
      delete requestIds[url];
      const event: CareEvent | undefined = events[0] && { ...events[0], custom_task_name: customTaskName };
      show(event ? { text: receiptText(event, plantName, false), undo: event.can_undo ? event : undefined, plantName } : { text: 'No tasks were due.' }, at);
      await reload();
    });
  }
  return {
    get receipt() { return receipt; },
    get working() { return Object.keys(busy).length > 0; },
    saving: (row: ListedTask) => !!busy[occurrence(row)],
    result, locked, act, undo, handleAll, reload, show,
    undoReceipt() { if (receipt?.undo) void undo(receipt.undo, receipt.plantName ?? ''); },
    dismiss() { receipt = null; },
  };
}
export type TaskActions = ReturnType<typeof taskActions>;
