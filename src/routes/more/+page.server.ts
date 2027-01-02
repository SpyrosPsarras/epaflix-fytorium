import { requirePermission } from '$lib/server/policy';
import { db } from '$lib/server/db';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async ({ locals }) => {
  const { member } = requirePermission(locals.identity, 'self');
  const { rows: [row] } = await db().query<{ display_name: string }>('SELECT display_name FROM members WHERE id = $1', [member.id]);
  return { name: row?.display_name ?? '' };
};
