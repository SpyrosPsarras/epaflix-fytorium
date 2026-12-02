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
  // Online on another network than before (Wi-Fi to mobile data): Kotlin refreshes when a new default network
  // becomes available (onAvailable).
  onNetworkChanged?(): void;
  // An online report for the same network: Kotlin's recheck refreshes on these too, so the app retries a read
  // that failed, without a second read when all is well.
  onStillOnline?(): void;
  onLost(): void;
}) {
  let online = true;
  let network: string | undefined;
  let defaultNetwork: string | null = null;
  // Counts reports, so a probe answer that comes after a newer report is ignored.
  let reports = 0;
  const listeners = new Set<() => void>();
  const report = (next: boolean, on?: string) => {
    reports += 1;
    const changed = next !== online;
    const switched = network !== undefined && on !== undefined && on !== network;
    online = next;
    // Only an online report names the network that counts; 'none' from an offline report would make the next
    // online report look like a switch.
    if (next && on !== undefined) network = on;
    if (changed) listeners.forEach((listener) => listener());
    // The reconnect steps (push, a read of the shown page) run when the network comes back from offline, as
    // Kotlin's page reload does; a switch to another network runs onNetworkChanged, and a repeat report for the
    // same network runs onStillOnline.
    if (next && changed) deps.onBack();
    else if (next && switched) deps.onNetworkChanged?.();
    else if (next) deps.onStillOnline?.();
    if (!next) deps.onLost();
  };
  return {
    online: () => online,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    report,
    // Android: a capability change of the validated default network, as Kotlin's recheck sees them. Another network
    // or transport is a switch; the same one is a repeat report. NetInfo is silent on both when type and
    // reachability stay the same, so this, not NetInfo's type, tells a switch on Android. The first one only seeds.
    defaultNetwork(id: string | null) {
      if (id === null) return;
      const previous = defaultNetwork;
      defaultNetwork = id;
      if (previous === null || !online) return;
      if (id !== previous) deps.onNetworkChanged?.();
      else deps.onStillOnline?.();
    },
    // Android: a background wake's own look at the system's network (a key when reachable, else null). It is
    // recorded without counting as a switch or a repeat report, since the wake reads once itself; the report still
    // runs a reconnect's steps, or a retry after a failed read.
    systemNetwork(id: string | null) {
      if (id !== null) defaultNetwork = id;
      report(id !== null);
    },
    async probe() {
      if (online) return;
      const seen = reports;
      try { await deps.request(); } catch { return; }
      if (!online && reports === seen) report(true);
    },
  };
}
