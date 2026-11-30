type Transport = (options: { method: string; url: string; headers: Record<string, string> }) => Promise<unknown>;

// The probe request: one plain GET /api/meta through the native transport, with no token and so no token refresh,
// so its first HTTP answer, a 401 included, is what counts.
export const metaProbe = (transport: Transport, serverUrl: string, appVersion: string) => () =>
  transport({ method: 'GET', url: `${serverUrl}/api/meta`, headers: { 'X-App-Version': appVersion, Accept: 'application/json' } });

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
  // Counts reports, so a probe answer that comes after a newer report is ignored.
  let reports = 0;
  const listeners = new Set<() => void>();
  const report = (next: boolean) => {
    reports += 1;
    const changed = next !== online;
    online = next;
    if (changed) listeners.forEach((listener) => listener());
    // The reconnect steps run when the network comes back, as Kotlin refreshes on onAvailable; an online report
    // that changes nothing (the first one at launch, a detail change) runs none.
    if (next && changed) deps.onBack();
    if (!next) deps.onLost();
  };
  return {
    online: () => online,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    report,
    async probe() {
      if (online) return;
      const seen = reports;
      try { await deps.request(); } catch { return; }
      if (!online && reports === seen) report(true);
    },
  };
}
