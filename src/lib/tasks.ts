import type { Task, TaskType } from './schedule/engine';
import { taskRules, taskTypes } from './schedule/rules';

const eventLabels = { completed: 'Completed', snoozed: 'Snoozed', skipped: 'Skipped' };
export function careEventLabel(kind: CareEvent['kind'], completedLabel = eventLabels.completed) {
  return kind === 'completed' ? completedLabel : eventLabels[kind];
}
// Calendar dates parse as UTC midnight, so the difference is whole days.
export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
export const lateLabel = (days: number) => days < 60 ? `${days}d late` : `${Math.floor(days / 30)}mo late`;
const shortDate = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDay = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export function dayLabel(day: string, today: string) {
  const days = daysBetween(today, day);
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : longDay.format(new Date(day));
}
export function postponedLabel(kind: 'snoozed' | 'skipped', until: string | null, subject = '') {
  return eventLabels[kind] + subject + (until ? ' until ' + shortDate.format(new Date(until + 'T00:00:00Z')) : '');
}

export type ScheduledTask = Task & { postponed: 'snoozed' | 'skipped' | null };
// The line under a task's name on the plant page.
export function careStatus(task: ScheduledTask, today: string) {
  if (task.status !== 'due') return '';
  const days = daysBetween(today, task.dueOn);
  if (days < 0) return counted(-days, 'day') + ' late';
  if (days === 0) return 'Due today';
  if (task.postponed) return postponedLabel(task.postponed, task.dueOn);
  return days === 1 ? 'Due tomorrow' : days > 14 ? 'Due ' + fullDate.format(new Date(task.dueOn)) : `Due in ${days} days`;
}
export type PlantSchedule = Record<TaskType, ScheduledTask> & { customTasks: Record<string, ScheduledTask & { name: string; custom_task_id: string }> };
export function taskKey(task: { task_type: TaskType | null; custom_task_id?: string | null }): string {
  return task.custom_task_id ?? task.task_type!;
}
export function taskPresentation(task: { task_type: TaskType | null; custom_task_name?: string | null }) {
  return task.task_type ? taskRules[task.task_type] : { label: task.custom_task_name ?? 'Deleted custom task', action: task.custom_task_name ?? 'custom task' };
}

const doneVerbs: Record<TaskType, string> = { water: 'Watered', fertilize: 'Fertilized', clean_leaves: 'Cleaned leaves of',
  remove_dead: 'Removed dead flowers and leaves from', cut_back: 'Cut back', repot: 'Repotted' };
function doneText(type: string | null | undefined, customTaskName: string | null, subject: string, watered: boolean) {
  const verb = doneVerbs[type as TaskType];
  return watered && type === 'fertilize' ? `Fertilized and watered ${subject}` : verb ? `${verb} ${subject}` : `${customTaskName ?? 'Deleted custom task'} done for ${subject}`;
}
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
// Undo reverses the whole server batch, so the words come from its batch fields (as the Android receipt does), never from the visible rows.
export function batchScope(event: CareEvent, plantName: string, customTaskName: string | null) {
  const plants = event.batch_plant_count!, events = event.batch_event_count!;
  if (event.batch_action === 'complete-all') return { text: `Handled ${counted(events, 'task')} for ${plantName}`, count: events };
  if (event.batch_action === 'rain') return { text: `Watered ${counted(plants, 'outdoor plant')}`, count: plants };
  // A card completes one task per plant, so any further events are the water linked to liquid fertilizing.
  const text = doneText(event.batch_task, customTaskName, counted(plants, 'plant'), events > plants);
  return { text, count: plants };
}

// watered says the server also recorded the water of liquid fertilizing.
export function receiptText(event: CareEvent, plantName: string, watered: boolean) {
  if (event.batch_id) return batchScope(event, plantName, event.custom_task_name ?? null).text;
  return event.kind === 'completed' ? doneText(event.task_type, event.custom_task_name ?? null, plantName, watered)
    : postponedLabel(event.kind, event.postponed_until ?? null, ` ${taskPresentation(event).action} for ${plantName}`);
}
// reversed is the number of events the server says the Undo reversed.
export function undoneText(event: CareEvent, plantName: string, reversed: number) {
  const plants = event.batch_plant_count!, events = event.batch_event_count!;
  if (event.batch_id && event.batch_action === 'complete-all') return `Undid ${counted(events, 'task')} for ${plantName}`;
  if (event.batch_id && event.batch_action === 'rain') return `Undid watering for ${counted(plants, 'outdoor plant')}`;
  const type = event.batch_id ? taskTypes.find(type => type === event.batch_task) ?? null : event.task_type;
  const watered = event.batch_id ? events > plants : reversed > 1;
  const postponed = { completed: '', snoozed: 'snooze of ', skipped: 'skip of ' }[event.kind];
  return `Undid ${postponed}${taskPresentation({ task_type: type, custom_task_name: event.custom_task_name }).action}${watered ? ' and watering' : ''} for ${event.batch_id ? counted(plants, 'plant') : plantName}`;
}

const postponedUndo = { completed: '', snoozed: ' snooze', skipped: ' skip' };
// Undoing an event also undoes the water linked to it, unless that water was undone on its own.
export function undoLabel(event: CareEvent, history: CareEvent[]) {
  if (event.batch_id) return 'Undo all ' + batchScope(event, '', null).count;
  const watered = history.some(other => other.linked_event_id === event.id && !other.undone_at);
  return 'Undo ' + taskPresentation(event).action + (watered ? ' and watering' : postponedUndo[event.kind]);
}

export type ListedTask = ScheduledTask & { plant_id: string; plant_name: string; site_name: string; cover_photo_id?: string | null; task_type: TaskType | null; custom_task_id?: string | null; custom_task_name?: string | null; completed_event?: CareEvent; postponed_until?: string | null };
export type TaskViewSettings = { sort: 'task' | 'plant' | 'site'; filter: 'all' | 'indoor' | 'outdoor'; show_completed: boolean };
export type TaskList = { today: string; view: 'today' | 'upcoming'; settings: TaskViewSettings; groups: Record<string, ListedTask[]>; sections: { key: string; label: string; day?: string; tasks: ListedTask[] }[] };
export function nextTask(list: TaskList) {
  const pending = list.sections.flatMap(section => section.tasks).flatMap(row => row.status === 'due' && !row.completed_event ? [{ row, due: row.dueOn }] : []);
  const next = pending.sort((a, b) => a.due.localeCompare(b.due))[0];
  return next ? `Next: ${taskPresentation(next.row).label} ${next.row.plant_name} · ${dayLabel(next.due, list.today)}` : null;
}
export type CareEvent = {
  id: string; plant_id: string; task_type: TaskType | null; custom_task_id?: string | null; custom_task_name?: string | null; kind: 'completed' | 'snoozed' | 'skipped'; occurred_at: string;
  linked_event_id?: string | null; batch_plant_count?: number; batch_event_count?: number;
  batch_action?: 'complete-all' | 'complete-type' | 'rain'; batch_task?: string | null; can_undo: boolean; batch_id: string | null; previous_pot: Record<string, unknown> | null;
  occurred_on: string; due_on?: string | null; postponed_until?: string | null; by_member: string | null; by_name: string; undone_at: string | null; undone_by: string | null; request_id: string;
};
