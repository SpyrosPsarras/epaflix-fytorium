import type { Api } from '../api/client';
import { NetworkError } from '../api/client';
import { WipeError } from './credentials';
import { requiresUpdate } from './version';
import * as diagnostics from '../diagnostics';

export type SessionState = {
  loggedIn: boolean;
  busy: boolean;
  message: string | null;
  updateRequired: boolean;
  // The server's minimum from /api/meta, for the update stop.
  minAppVersion: string | null;
  serverVersion: string | null;
  // When serverVersion was read, so About can tell it from the cache's newer or older /api/meta.
  serverVersionAt: number | null;
};

export function loginError(code: string): string {
  switch (code) {
    case 'not_member': return "This account isn't in a household yet.";
    case 'access_denied': return 'Login was cancelled.';
    case 'server_error': return "Fytorium couldn't finish the login. Try again.";
    default: return "Login didn't work. Try again.";
  }
}

const OFFLINE = "Can't reach Fytorium. Check the connection and try again.";

type Deps = { api: Api; loggedIn(): boolean; appVersion: string; ready(): boolean; onLoggedIn(): void; onCheckAgain?(): void };

export function createSession(deps: Deps) {
  let state: SessionState = {
    loggedIn: deps.loggedIn(), busy: false, message: null, updateRequired: false, minAppVersion: null, serverVersion: null, serverVersionAt: null,
  };
  const listeners = new Set<() => void>();
  const queued: string[] = [];
  const handled = new Set<string>();
  let recheckWaiting = false;

  function set(patch: Partial<SessionState>) {
    state = { ...state, ...patch, loggedIn: deps.loggedIn() };
    listeners.forEach((listener) => listener());
  }

  // What /api/meta says: the app is current, needs an update, or the check failed (any other status, or a 200 that
  // cannot be read), which leaves the stop as it was (Kotlin SessionController).
  async function checkVersionNow(): Promise<'current' | 'required' | 'failed'> {
    const response = await deps.api.request('/api/meta');
    let minimum: string | null = null;
    let server: string | null = null;
    let readable = false;
    try {
      const json = JSON.parse(response.body);
      const named = json?.minAppVersion;
      readable = typeof json === 'object' && json !== null && !Array.isArray(json) && (named === undefined || named === null || typeof named === 'string');
      if (typeof named === 'string' && named.trim()) minimum = named;
      if (typeof json?.serverVersion === 'string') server = json.serverVersion;
    } catch { /* a 426 or 404 has no usable body */ }
    let required: boolean | null = null;
    if (response.status === 426) required = true;
    else if (response.status >= 200 && response.status < 300 && readable) required = requiresUpdate(response.status, response.body, deps.appVersion);
    if (required === null) return 'failed';
    set({
      updateRequired: required, minAppVersion: required ? minimum ?? state.minAppVersion : null,
      ...(server ? { serverVersion: server, serverVersionAt: Date.now() } : {}),
    });
    return required ? 'required' : 'current';
  }

  let logoutWaiting = false;
  let reconnectWaiting = false;
  function runLogout() {
    recheckWaiting = false;
    reconnectWaiting = false;
    work(async () => {
      await deps.api.logout();
      recheckWaiting = false;
      reconnectWaiting = false;
      set({ updateRequired: false });
    });
  }

  function reconnect() {
    work(async () => {
      const result = await checkVersionNow();
      if (result === 'required') set({ message: `Still needs ${state.minAppVersion ?? 'a newer Fytorium'} or newer.` });
      if (result === 'failed') set({ message: "Fytorium isn't responding. Try again." });
    }, 'Checking needs a connection.');
  }

  function work(action: () => Promise<void>, offline = OFFLINE) {
    if (state.busy) return;
    set({ busy: true, message: null });
    void (async () => {
      try {
        await action();
      } catch (error) {
        diagnostics.record('NETWORK_UNAVAILABLE');
        set({ message: error instanceof WipeError ? `${error.message} Try again.` : error instanceof NetworkError ? offline : OFFLINE });
      } finally {
        set({ busy: false });
        // A confirmed logout waits for the check in flight, then runs before anything automatic; it ends the
        // version stop, so a recheck queued meanwhile goes too (W5a-P12: the login screen shows).
        if (logoutWaiting) { logoutWaiting = false; recheckWaiting = false; reconnectWaiting = false; runLogout(); }
        // A reconnect that came during a check runs its own check once, if the stop is still up; it answers a
        // waiting recheck too.
        if (reconnectWaiting) {
          reconnectWaiting = false;
          if (state.updateRequired) { recheckWaiting = false; reconnect(); }
        }
        if (recheckWaiting) { recheckWaiting = false; recheck(); }
        while (!state.busy && queued.length) handleRedirect(queued.shift()!);
      }
    })();
  }

  function handleRedirect(redirect: string) {
    if (!deps.ready() || deps.loggedIn() || handled.has(redirect)) return;
    if (state.busy) { queued.push(redirect); return; }
    handled.add(redirect);
    work(async () => {
      const error = await deps.api.completeLogin(redirect);
      if (error) {
        diagnostics.record('LOGIN_REJECTED');
        set({ message: loginError(error) });
      } else {
        set({});
        deps.onLoggedIn();
      }
      await checkVersionNow();
    });
  }

  function recheck() {
    if (state.busy) recheckWaiting = true;
    else work(async () => { await checkVersionNow(); });
  }

  return {
    get: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: () => work(async () => { await checkVersionNow(); }),
    // Login waits for first-run cleanup, so a retried cleanup never wipes a new session.
    async loginUrl(): Promise<string | null> {
      if (!deps.ready()) {
        set({ message: "Fytorium couldn't finish setting up. Close it and open it again." });
        return null;
      }
      try {
        return await deps.api.loginUrl();
      } catch (error) {
        if (!(error instanceof WipeError)) throw error;
        set({ message: `${error.message} Try again.` });
        return null;
      }
    },
    loginLaunchFailed() {
      void deps.api.cancelLogin();
      diagnostics.record('LOGIN_REJECTED');
      set({ message: "Couldn't open login. Install a browser and try again." });
    },
    handleRedirect,
    // The stop goes with the session, and only once it has ended: until then it keeps the cached pages covered.
    logout() {
      if (state.busy) logoutWaiting = true;
      else runLogout();
    },
    // A reconnect after a check without a connection checks the version again, with Check again's messages; the
    // reconnect itself already refreshes the data.
    reconnected() {
      if (state.busy) reconnectWaiting = true;
      else reconnect();
    },
    recheck,
    // A 426 from any request shows the stop at once; /api/meta then refreshes its details.
    updateRequired(minimum: string | null) {
      if (state.updateRequired) return;
      set({ updateRequired: true, minAppVersion: minimum ?? state.minAppVersion });
      recheck();
    },
    checkAgain(checkedAt: () => string) {
      if (state.busy) return;
      // Each accepted Check again also retries the data reads, beside the version check and whatever it answers
      // (Kotlin onCheckAgain, W5a-P12); the automatic recheck after a 426 does not, so a server whose data routes
      // and /api/meta disagree cannot make the app loop.
      // The session's own stop is up from the tap until the version check confirms the app is current; with the
      // data side, both checks have to pass before the shell shows (W5a-P12). While it is up, a 426 meanwhile
      // starts no second version check.
      set({ updateRequired: true });
      deps.onCheckAgain?.();
      work(async () => {
        const result = await checkVersionNow();
        if (result === 'required') set({ message: `Still needs ${state.minAppVersion ?? 'a newer Fytorium'} or newer. Checked ${checkedAt()}.` });
        if (result === 'failed') set({ message: "Fytorium isn't responding. Try again." });
      }, 'Checking needs a connection.');
    },
    copyDiagnostics(appVersion: string): string {
      set({ message: 'Diagnostics copied' });
      return diagnostics.copyText(appVersion);
    },
    sessionChanged: () => set({}),
  };
}

export type Session = ReturnType<typeof createSession>;
