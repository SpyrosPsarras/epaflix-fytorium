import { error, json } from '@sveltejs/kit';
import { checkOrigin } from '$lib/server/sites';
import { setTimezone } from '$lib/server/household-timezone';
import { readJsonObject } from '$lib/server/json';
import type { RequestHandler } from './$types';
export const PUT: RequestHandler = async ({ locals, request }) => {
  if (!locals.identity) error(401, 'Login required');
  checkOrigin(request);
  return json(await setTimezone(locals.identity.household.id, (await readJsonObject(request)).timezone));
};
