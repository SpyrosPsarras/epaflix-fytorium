// One online value for the UI, the repository and the photo cache. NetInfo reports it; on iOS a foreground while
// marked offline also asks Fytorium once, since NetInfo can miss a reconnect while the app is suspended. Any HTTP
// answer, even an error status, proves the network is back; what the answer means is for the refresh to say.
export function createConnectivity(deps: {
  request(): Promise<unknown>;
  // The network came back: the same steps for a NetInfo event and for a probe that got an answer.
  onBack(): void;
  onLost(): void;
}) {
  let online = true;
  const listeners = new Set<() => void>();
  const report = (next: boolean) => {
    const changed = next !== online;
    online = next;
    if (changed) listeners.forEach((listener) => listener());
    if (next) deps.onBack(); else deps.onLost();
  };
  return {
    online: () => online,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    report,
    async probe() {
      if (online) return;
      try { await deps.request(); } catch { return; }
      if (!online) report(true);
    },
  };
}
