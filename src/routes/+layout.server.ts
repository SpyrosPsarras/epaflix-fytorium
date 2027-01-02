import type { LayoutServerLoad } from './$types';
// Public pages have no identity and show no tab bar.
export const load: LayoutServerLoad = ({ locals }) => ({ role: locals.identity?.member.role ?? null });
