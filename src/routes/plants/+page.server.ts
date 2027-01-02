import { error } from '@sveltejs/kit';
import { lateDaysByPlant, type Plant } from '$lib/plants';
import { requirePermission } from '$lib/server/policy';
import { listedTaskContext } from '$lib/server/tasks';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async ({ fetch, locals }) => {
  const identity = requirePermission(locals.identity, 'edit');
  // As the home feed: every location, whatever Today's filter.
  const [response, { tasks }] = await Promise.all([fetch('/api/plants'), listedTaskContext(identity, { view: 'today', forFeed: true })]);
  if (!response.ok) error(response.status, 'Could not load plants');
  return { plants: await response.json() as Plant[], late: lateDaysByPlant(tasks) };
};
