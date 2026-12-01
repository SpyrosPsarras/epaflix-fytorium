import { NetworkError, type Api } from '../api/client';
import { createSession } from '../session/controller';
import { WipeError } from '../session/credentials';

type Meta = { status: number; body: string } | 'offline' | Promise<{ status: number; body: string }>;

function harness({ ready = true } = {}) {
  let loggedIn = false;
  const logins: string[] = [];
  const metas: Meta[] = [];
  const metaCalls = { count: 0 };
  let release: (() => void) | null = null;
  let logoutHeld: (() => void) | null = null;
  let wipeFails = false;
  const api = {
    request: async () => {
      metaCalls.count += 1;
      const queued = metas.shift() ?? { status: 200, body: '{"minAppVersion":null}' };
      const next = queued instanceof Promise ? await queued : queued;
      if (next === 'offline') throw new NetworkError("Can't reach Fytorium.");
      return { ...next, headers: {} };
    },
    completeLogin: async (redirect: string) => {
      logins.push(redirect);
      if (release) await new Promise<void>((resolve) => { release = resolve; });
      loggedIn = true;
      return null;
    },
    cancelLogin: async () => undefined,
    loginUrl: async () => {
      if (wipeFails) throw new WipeError("Fytorium couldn't clear the last login on this phone.");
      return 'https://fytorium.test/auth/login';
    },
    logout: async () => {
      if (logoutHeld) await new Promise<void>((resolve) => { logoutHeld = resolve; });
      loggedIn = false;
    },
  } as unknown as Api;
  const stopCleared = jest.fn();
  const session = createSession({ api, appVersion: '2.0.0', loggedIn: () => loggedIn, ready: () => ready, onLoggedIn: () => undefined, onCheckAgain: stopCleared });
  return {
    session, logins, metas, stopCleared, metaCalls,
    holdLogin() { release = () => undefined; },
    failWipe(value: boolean) { wipeFails = value; },
    releaseLogin() { const done = release; release = null; done?.(); },
    holdLogout() { logoutHeld = () => undefined; },
    releaseLogout() { const done = logoutHeld; logoutHeld = null; done?.(); },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the same redirect from two sources completes once', async () => {
  const h = harness();
  h.session.handleRedirect('com.epaflix.fytorium:/oauth2redirect?code=a&state=s');
  h.session.handleRedirect('com.epaflix.fytorium:/oauth2redirect?code=a&state=s');
  await settle();
  expect(h.logins).toHaveLength(1);
  expect(h.session.get().loggedIn).toBe(true);
});

test('a redirect that arrives during a version check waits its turn', async () => {
  const h = harness();
  h.session.start();
  h.session.handleRedirect('com.epaflix.fytorium:/oauth2redirect?code=b&state=s');
  expect(h.logins).toHaveLength(0);
  await settle();
  await settle();
  expect(h.logins).toHaveLength(1);
});

test('a redirect before first-run cleanup finished is ignored, and login says why', async () => {
  const h = harness({ ready: false });
  h.session.handleRedirect('com.epaflix.fytorium:/oauth2redirect?code=c&state=s');
  await settle();
  expect(h.logins).toHaveLength(0);
  await expect(h.session.loginUrl()).resolves.toBeNull();
  expect(h.session.get().message).toMatch(/couldn't finish setting up/);
});

test('a 426 from any request shows the stop at once, and /api/meta refreshes its details', async () => {
  const h = harness();
  h.metas.push({ status: 200, body: '{"minAppVersion":"3.1.0","serverVersion":"synthetic"}' });
  h.session.updateRequired('3.0.0');
  expect(h.session.get()).toMatchObject({ updateRequired: true, minAppVersion: '3.0.0' });
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, minAppVersion: '3.1.0', serverVersion: 'synthetic' });
});

test('the stop from a 426 stays when /api/meta cannot be reached', async () => {
  const h = harness();
  h.metas.push('offline');
  h.session.updateRequired('3.0.0');
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, minAppVersion: '3.0.0' });
});

test('Check again offline says it needs a connection and keeps the stop', async () => {
  const h = harness();
  h.metas.push({ status: 426, body: '' });
  h.session.start();
  await settle();
  expect(h.session.get().updateRequired).toBe(true);
  h.metas.push('offline');
  h.session.checkAgain(() => '12:00:00');
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, message: 'Checking needs a connection.' });
});

test('logout drops the stop once the session has ended, not while the logout request waits', async () => {
  const h = harness();
  h.metas.push({ status: 426, body: '' });
  h.session.start();
  await settle();
  h.holdLogout();
  h.session.logout();
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true });
  h.releaseLogout();
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: false, loggedIn: false });
});

test('tapping Log in while an earlier wipe cannot finish says why and opens no browser', async () => {
  const h = harness();
  h.failWipe(true);
  await expect(h.session.loginUrl()).resolves.toBeNull();
  expect(h.session.get().message).toBe("Fytorium couldn't clear the last login on this phone. Try again.");
  h.failWipe(false);
  await expect(h.session.loginUrl()).resolves.toBe('https://fytorium.test/auth/login');
});

test('every Check again also retries the data reads, whether the stop stays or clears (Kotlin onCheckAgain)', async () => {
  const h = harness();
  h.metas.push({ status: 200, body: '{"minAppVersion":"3.1.0"}' });
  h.session.updateRequired('3.1.0');
  await settle();
  h.metas.push({ status: 200, body: '{"minAppVersion":"3.1.0"}' });
  h.session.checkAgain(() => '10:00');
  await settle();
  expect(h.stopCleared).toHaveBeenCalledTimes(1);
  h.metas.push({ status: 200, body: '{"minAppVersion":"1.0.0"}' });
  h.session.checkAgain(() => '10:01');
  await settle();
  expect(h.session.get().updateRequired).toBe(false);
  expect(h.stopCleared).toHaveBeenCalledTimes(2);
});

test('the recheck after a 426 that finds the version fine lifts its stop but reads no data, so it cannot loop', async () => {
  const h = harness();
  h.metas.push({ status: 200, body: '{"minAppVersion":"1.0.0"}' });
  h.session.updateRequired('3.1.0');
  await settle();
  expect(h.session.get().updateRequired).toBe(false);
  expect(h.stopCleared).not.toHaveBeenCalled();
});

test('Check again with the version already fine still asks for the reads, for a stop the data keeps up', async () => {
  const h = harness();
  h.metas.push({ status: 200, body: '{"minAppVersion":"1.0.0"}' });
  h.session.checkAgain(() => '10:00');
  await settle();
  expect(h.stopCleared).toHaveBeenCalledTimes(1);
});

test('Check again retries the data reads even when the version check cannot reach Fytorium, once per accepted tap', async () => {
  const h = harness();
  h.metas.push('offline');
  h.session.checkAgain(() => '10:00');
  h.session.checkAgain(() => '10:00');
  await settle();
  expect(h.stopCleared).toHaveBeenCalledTimes(1);
  expect(h.session.get().message).toBe('Checking needs a connection.');
});

test('a 426 while Check again holds the stop starts no second version check, and the check result stands', async () => {
  const h = harness();
  h.metas.push('offline');
  h.session.checkAgain(() => '10:00');
  h.session.updateRequired('3.1.0');
  await settle();
  expect(h.metaCalls.count).toBe(1);
  expect(h.session.get().message).toBe('Checking needs a connection.');
});

test('Check again keeps the session stop up from the tap until the version check confirms the app is current', async () => {
  const h = harness();
  h.metas.push('offline');
  h.session.checkAgain(() => '10:00');
  expect(h.session.get().updateRequired).toBe(true);
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, message: 'Checking needs a connection.' });
  h.metas.push({ status: 200, body: '{"minAppVersion":"1.0.0"}' });
  h.session.checkAgain(() => '10:01');
  await settle();
  expect(h.session.get().updateRequired).toBe(false);
});

test('a 426 after an offline Check again starts no version check while the stop is still up', async () => {
  const h = harness();
  h.metas.push('offline');
  h.session.checkAgain(() => '10:00');
  await settle();
  h.session.updateRequired('3.1.0');
  await settle();
  expect(h.metaCalls.count).toBe(1);
  expect(h.session.get().message).toBe('Checking needs a connection.');
});

test('Check again lifts the version stop only on a reply it can read that says the app is current', async () => {
  const h = harness();
  h.metas.push({ status: 200, body: '<html>proxy</html>' });
  h.session.checkAgain(() => '10:00');
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, message: "Fytorium isn't responding. Try again." });
  h.metas.push({ status: 503, body: '' });
  h.session.checkAgain(() => '10:01');
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, message: "Fytorium isn't responding. Try again." });
  h.metas.push({ status: 200, body: '{"minAppVersion":null}' });
  h.session.checkAgain(() => '10:02');
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: false, minAppVersion: null });
});

test('a check that finds the app current forgets the old minimum', async () => {
  const h = harness();
  h.metas.push({ status: 200, body: '{"minAppVersion":"3.0.0"}' });
  h.session.start();
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, minAppVersion: '3.0.0' });
  h.metas.push({ status: 200, body: '{"minAppVersion":"1.0.0"}' });
  h.session.checkAgain(() => '10:00');
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: false, minAppVersion: null });
  h.metas.push('offline');
  h.session.checkAgain(() => '10:01');
  await settle();
  expect(h.session.get().minAppVersion).toBeNull();
});

test('a logout confirmed while a version check runs runs after it, and a recheck queued meanwhile goes', async () => {
  const h = harness();
  let answer!: (reply: { status: number; body: string }) => void;
  h.metas.push(new Promise((resolve) => { answer = resolve; }));
  h.session.recheck();
  await settle();
  h.session.logout();
  h.session.recheck();
  answer({ status: 200, body: '{"minAppVersion":"3.1.0"}' });
  await settle();
  await settle();
  expect(h.session.get()).toMatchObject({ loggedIn: false, updateRequired: false });
  expect(h.metaCalls.count).toBe(1);
});

test('a reconnect after an offline check checks the version with Check again messages', async () => {
  const h = harness();
  h.metas.push('offline');
  h.session.checkAgain(() => '10:00');
  await settle();
  h.metas.push({ status: 503, body: '' });
  h.session.reconnected();
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, message: "Fytorium isn't responding. Try again." });
  h.metas.push({ status: 200, body: '{"minAppVersion":null}' });
  h.session.reconnected();
  await settle();
  expect(h.session.get().updateRequired).toBe(false);
});

test('a 404 from /api/meta is a failed check, as Kotlin, and leaves the stop up', async () => {
  const h = harness();
  h.metas.push({ status: 404, body: '' });
  h.session.checkAgain(() => '10:00');
  await settle();
  expect(h.session.get()).toMatchObject({ updateRequired: true, message: "Fytorium isn't responding. Try again." });
});

test('a reconnect during a running check runs its own check after it, and a confirmed logout cancels it', async () => {
  const h = harness();
  let answer!: (reply: { status: number; body: string }) => void;
  h.metas.push(new Promise((resolve) => { answer = resolve; }));
  h.session.checkAgain(() => '10:00');
  h.session.reconnected();
  answer({ status: 503, body: '' });
  h.metas.push({ status: 200, body: '{"minAppVersion":null}' });
  await settle();
  await settle();
  expect(h.metaCalls.count).toBe(2);
  expect(h.session.get().updateRequired).toBe(false);

  const again = harness();
  let reply!: (value: { status: number; body: string }) => void;
  again.metas.push(new Promise((resolve) => { reply = resolve; }));
  again.session.checkAgain(() => '10:00');
  again.session.reconnected();
  again.session.logout();
  reply({ status: 503, body: '' });
  await settle();
  await settle();
  expect(again.metaCalls.count).toBe(1);
  expect(again.session.get()).toMatchObject({ loggedIn: false, updateRequired: false });
});

test('a reconnect that finds no stop left to check keeps the recheck a stop raised meanwhile', async () => {
  const h = harness();
  let answer!: (reply: { status: number; body: string }) => void;
  h.metas.push(new Promise((resolve) => { answer = resolve; }));
  h.session.recheck();
  await settle();
  h.session.updateRequired(null);
  h.session.reconnected();
  answer({ status: 200, body: '{"minAppVersion":null}' });
  await settle();
  await settle();
  expect(h.metaCalls.count).toBe(2);
});
