import { error } from '@sveltejs/kit';
export function load() { error(403, 'Not a member. Ask the owner for an invite.'); }
