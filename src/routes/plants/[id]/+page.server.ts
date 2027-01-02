import { weatherReport } from '$lib/server/weather/cache';
import { error } from '@sveltejs/kit';
import { photoToday } from '$lib/server/photos';
import type { PhotoUpdate } from '$lib/photos';
import type { PlantSpeciesChange } from '$lib/plants';
import type { ListedSite } from '$lib/sites';
import type { CareEvent, PlantSchedule, TaskList } from '$lib/tasks';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async ({ fetch, params, parent, locals }) => {
  const { plant } = await parent();
  if (locals.identity?.member.role === 'sitter') {
    // Sitters may not read the history, so today's events are their own from Today.
    const [tasks, listed] = await Promise.all([fetch('/api/plants/' + params.id + '/tasks'), fetch('/api/tasks?view=today')]);
    if (!tasks.ok) error(tasks.status, 'Could not load the schedule');
    if (!listed.ok) error(listed.status, 'Could not load today\'s care');
    const { today, sections } = await listed.json() as TaskList;
    const events = sections.flatMap(section => section.tasks).flatMap(row => row.plant_id === params.id && row.completed_event ? [row.completed_event] : [])
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    return { sitter: true as const, identity: locals.identity, today, events, tasks: await tasks.json() as PlantSchedule };
  }
  let sites: ListedSite[] = [];
  if (plant.status === 'graveyard') {
    const response = await fetch('/api/sites');
    if (!response.ok) error(response.status, 'Could not load sites for restore');
    sites = await response.json();
  }
  const [tasks, history, photos, changes] = await Promise.all([
    fetch('/api/plants/' + params.id + '/tasks'), fetch('/api/plants/' + params.id + '/history'), fetch('/api/plants/' + params.id + '/photos'), fetch('/api/plants/' + params.id + '/species-changes'),
  ]);
  if (!tasks.ok) error(tasks.status, 'Could not load the schedule');
  if (!history.ok) error(history.status, 'Could not load care history');
  if (!photos.ok) error(photos.status, 'Could not load photo updates');
  if (!changes.ok) error(changes.status, 'Could not load species history');
  const today = photoToday(locals.identity!.household.timezone);
  const events = await history.json() as CareEvent[];
  return { sitter: false as const, today, events: events.filter(event => event.occurred_on === today && !event.undone_at), weather: await weatherReport(locals.identity!.household, locals.identity!.language, params.id), sites, speciesChanges: await changes.json() as PlantSpeciesChange[], tasks: await tasks.json() as PlantSchedule, history: events, updates: await photos.json() as PhotoUpdate[], photoToday: today };
};
