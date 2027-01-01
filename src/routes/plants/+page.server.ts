import { error } from '@sveltejs/kit';
import { lateDaysByPlant, type Plant } from '$lib/plants';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async ({ fetch }) => {
  const [response, tasks] = await Promise.all([fetch('/api/plants'), fetch('/api/tasks')]);
  if (!response.ok) error(response.status, 'Could not load plants');
  if (!tasks.ok) error(tasks.status, 'Could not load late tasks');
  return { plants: await response.json() as Plant[], late: lateDaysByPlant(await tasks.json()) };
};
