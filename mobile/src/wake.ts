// A background wake (Android's worker, iOS's task) reads the network, then makes sure one full read pass starts after
// it began. A pass its own network check started (a reconnect, a retry after a failed read), or one queued behind an
// earlier read meanwhile, is that pass: the wake waits for it, or is done if it already ended. Otherwise it queues a
// pass after a read that was running before it, whose answer may predate the change that woke it, or starts one.
export async function backgroundWake(deps: {
  care: { refreshing(): boolean; passes(): number; refresh(mode: 'queue' | 'join'): Promise<void> };
  signedIn(): boolean;
  readNetwork(): unknown;
}): Promise<void> {
  const passes = deps.care.passes();
  const earlier = deps.care.refreshing();
  await deps.readNetwork();
  if (!deps.signedIn()) return;
  if (deps.care.passes() > passes) {
    if (deps.care.refreshing()) await deps.care.refresh('join');
    return;
  }
  await deps.care.refresh(earlier ? 'queue' : 'join');
}
