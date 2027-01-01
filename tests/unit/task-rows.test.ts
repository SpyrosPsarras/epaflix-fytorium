import { expect, test } from 'vitest';
import { careStatus, dayLabel, lateLabel, nextTask, receiptText, undoneText, type CareEvent, type ListedTask, type TaskList } from '../../src/lib/tasks';

const batch = '00000000-0000-4000-8000-000000000002';
const event = (fields: object) => ({ batch_id: null, kind: 'completed', task_type: 'water', ...fields }) as unknown as CareEvent;

test.each([[1, '1d late'], [59, '59d late'], [60, '2mo late'], [89, '2mo late'], [90, '3mo late']])('%d late days read "%s"', (days, label) => {
  expect(lateLabel(days)).toBe(label);
});

test.each([['2026-11-17', 'Today'], ['2026-11-18', 'Tomorrow'], ['2026-11-19', 'Thursday 19 Nov'], ['2026-12-01', 'Tuesday 1 Dec']])('%s is headed "%s"', (day, label) => {
  expect(dayLabel(day, '2026-11-17')).toBe(label);
});

test.each([
  ['Watered Thyme', {}, false],
  ['Fertilized and watered Thyme', { task_type: 'fertilize' }, true],
  ['Fertilized Thyme', { task_type: 'fertilize' }, false],
  ['Synthetic misting done for Thyme', { task_type: null, custom_task_name: 'Synthetic misting' }, false],
  ['Snoozed watering for Thyme until Thu 19 Nov', { kind: 'snoozed', postponed_until: '2026-11-19' }, false],
  ['Skipped leaf cleaning for Thyme until Tue 15 Dec', { kind: 'skipped', task_type: 'clean_leaves', postponed_until: '2026-12-15' }, false],
  ['Watered 9 plants', { batch_id: batch, batch_action: 'complete-type', batch_task: 'water', batch_plant_count: 9, batch_event_count: 9 }, false],
  ['Handled 3 tasks for Thyme', { batch_id: batch, batch_action: 'complete-all', batch_plant_count: 1, batch_event_count: 3 }, false],
] as const)('a receipt says "%s"', (text, fields, watered) => {
  expect(receiptText(event(fields), 'Thyme', watered)).toBe(text);
});

test.each([
  ['Undid watering for Thyme', {}, 1],
  ['Undid fertilizing and watering for Thyme', { task_type: 'fertilize' }, 2],
  ['Undid snooze of watering for Thyme', { kind: 'snoozed' }, 1],
  ['Undid skip of Synthetic misting for Thyme', { kind: 'skipped', task_type: null, custom_task_name: 'Synthetic misting' }, 1],
  ['Undid watering for 9 plants', { batch_id: batch, batch_action: 'complete-type', batch_task: 'water', batch_plant_count: 9, batch_event_count: 9 }, 9],
  ['Undid fertilizing and watering for 2 plants', { batch_id: batch, batch_action: 'complete-type', batch_task: 'fertilize', batch_plant_count: 2, batch_event_count: 4 }, 4],
  // The row may be the linked water of the batch, so the batch's own task names it.
  ['Undid Synthetic misting for 1 plant', { batch_id: batch, batch_action: 'complete-type', batch_task: batch, custom_task_name: 'Synthetic misting', task_type: null, batch_plant_count: 1, batch_event_count: 1 }, 1],
  ['Undid 3 tasks for Thyme', { batch_id: batch, batch_action: 'complete-all', batch_plant_count: 1, batch_event_count: 3 }, 3],
  ['Undid watering for 3 outdoor plants', { batch_id: batch, batch_action: 'rain', batch_plant_count: 3, batch_event_count: 3 }, 3],
] as const)('after Undo a receipt says "%s"', (text, fields, reversed) => {
  expect(undoneText(event(fields), 'Thyme', reversed)).toBe(text);
});

test.each([
  ['1 day late', '2026-11-16', null], ['3 days late', '2026-11-14', null], ['Due today', '2026-11-17', null], ['Due tomorrow', '2026-11-18', null],
  ['Due in 14 days', '2026-12-01', null], ['Due 2 Dec 2026', '2026-12-02', null], ['Snoozed until Thu 19 Nov', '2026-11-19', 'snoozed'],
] as const)('a care row says "%s"', (text, dueOn, postponed) => {
  expect(careStatus({ status: 'due', dueOn, intervalDays: 7, lateDays: 0, basedOn: [], postponed }, '2026-11-17')).toBe(text);
});

test('the empty day names the earliest pending task, never a completed one', () => {
  const row = (fields: object) => ({ status: 'due', plant_name: 'Fern', task_type: 'water', ...fields }) as unknown as ListedTask;
  const list = (...tasks: ListedTask[]) => ({ today: '2026-06-01', sections: [{ key: 'all', label: 'All', tasks }] }) as unknown as TaskList;
  expect(nextTask(list(row({ dueOn: '2026-06-09' }), row({ dueOn: '2026-06-04', task_type: 'fertilize' }), row({ dueOn: '2026-06-02', completed_event: event({}) })))).toBe('Next: Fertilize Fern · Thursday 4 Jun');
  expect(nextTask(list())).toBeNull();
});
