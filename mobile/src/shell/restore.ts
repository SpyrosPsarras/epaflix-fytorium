import type { NavigationState } from '@react-navigation/native';

export type SavedNavigation = { member: string; state: unknown } | null;

// N3: pages and drafts come back only when Android recreated this activity from saved state, for the same member and role.
// Anything else (a cold start, a new login, a background start that came first) starts at Today and drops the drafts.
// The unbound stop question (signed out, or signed in before a member is known) comes back only when Android
// recreated the activity. App decides for a signed-out mount and leaves a signed-in one to the shell, so the
// recreation flag, which can be taken once, goes to one of them.
export function decideStopQuestion(deps: { loggedIn: boolean; takeRestored(): boolean; clear(): void }) {
  if (deps.loggedIn) return;
  if (!deps.takeRestored()) deps.clear();
}

export function decideRestore(input: { restored: boolean; member: string | null; saved: SavedNavigation }): { state?: NavigationState; wipe: boolean } {
  if (input.restored && input.member && input.saved?.member === input.member) return { state: input.saved.state as NavigationState, wipe: false };
  return { wipe: true };
}
