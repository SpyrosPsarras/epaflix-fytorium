// A background wake (Android's worker, iOS's task) reads the network, then reads once. A read already running
// before the wake may have been answered before the change that woke it, so the wake queues a pass after it; a read
// the wake's own network check started (a reconnect, a retry after a failed read) is fresh, so the wake joins it.
export async function backgroundWake(deps: {
  care: { refreshing(): boolean; refresh(mode: 'queue' | 'join'): Promise<void> };
  signedIn(): boolean;
  readNetwork(): unknown;
}): Promise<void> {
  const earlier = deps.care.refreshing();
  await deps.readNetwork();
  if (deps.signedIn()) await deps.care.refresh(earlier ? 'queue' : 'join');
}
