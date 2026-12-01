import type { NavigationState } from '@react-navigation/native';

export type SavedNavigation = { member: string; state: unknown } | null;

// N3: pages and drafts come back only when Android recreated this activity from saved state, for the same member and role.
// Anything else (a cold start, a new login, a background start that came first) starts at Today and drops the drafts.
// The unbound stop question (signed out, or signed in before a member is known) comes back only when Android
// recreated the activity, whatever the navigation does: with no member yet, the navigation is always wiped.
export function decideStopQuestion(input: { restored: boolean; clear(): void }) {
  if (!input.restored) input.clear();
}

// A signed-in shell mount: the recreation flag, taken once, decides the navigation and the unbound question apart.
export function startShell(input: { restored: boolean; member: string | null; saved: SavedNavigation; wipe(): void; clearQuestion(): void }) {
  decideStopQuestion({ restored: input.restored, clear: input.clearQuestion });
  const decision = decideRestore(input);
  if (decision.wipe) input.wipe();
  return decision.state;
}

export function decideRestore(input: { restored: boolean; member: string | null; saved: SavedNavigation }): { state?: NavigationState; wipe: boolean } {
  if (input.restored && input.member && input.saved?.member === input.member) return { state: input.saved.state as NavigationState, wipe: false };
  return { wipe: true };
}
