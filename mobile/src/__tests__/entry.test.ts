test('iOS defines the refresh task before a signed-in start schedules it, and a wake asks Fytorium before reading', async () => {
  const order: string[] = [];
  let task: (() => Promise<unknown>) | null = null;
  (globalThis as { ErrorUtils?: unknown }).ErrorUtils ??= {};
  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({ AppRegistry: { registerHeadlessTask: () => order.push('headless') }, Platform: { OS: 'ios' } }));
    jest.doMock('expo', () => ({ registerRootComponent: () => order.push('root') }));
    jest.doMock('expo-task-manager', () => ({ defineTask: (_name: string, run: () => Promise<unknown>) => { order.push('define'); task = run; } }));
    jest.doMock('expo-background-task', () => ({ BackgroundTaskResult: { Success: 1 } }));
    jest.doMock('../diagnostics', () => ({ record: () => undefined }));
    jest.doMock('../crash', () => ({ installCrashHandler: () => undefined }));
    jest.doMock('../refresh', () => ({ refreshInBackground: async (options: unknown) => { order.push(`refresh ${JSON.stringify(options)}`); } }));
    jest.doMock('../services', () => ({
      BACKGROUND_TASK: 'task', care: {}, background: {}, credentials: { tokens: () => ({}) },
      connection: { probe: async () => { order.push('probe'); } },
    }));
    jest.doMock('../session/start', () => ({ reconcileStart: ({ signedIn }: { signedIn: boolean }) => order.push(`start ${signedIn}`) }));
    jest.doMock('../App', () => ({ __esModule: true, default: () => null }));
    require('../../index');
  });
  expect(order).toEqual(['headless', 'define', 'start true', 'root']);
  await task!();
  // The wake joins the refresh its probe may have started instead of asking for a second one.
  expect(order.slice(4)).toEqual(['probe', 'refresh {"join":true}']);
});

test('Android: a background wake reads the network itself, joins the read a reconnect it found started, and otherwise queues', async () => {
  for (const [before, after, join] of [[false, true, true], [true, true, false], [false, false, false]] as const) {
    const order: string[] = [];
    let task: (() => () => Promise<unknown>) | null = null;
    let online: boolean = before;
    (globalThis as { ErrorUtils?: unknown }).ErrorUtils ??= {};
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ AppRegistry: { registerHeadlessTask: (_name: string, make: () => () => Promise<unknown>) => { task = make; } }, Platform: { OS: 'android' } }));
      jest.doMock('expo', () => ({ registerRootComponent: () => undefined }));
      jest.doMock('../diagnostics', () => ({ record: () => undefined }));
      jest.doMock('../crash', () => ({ installCrashHandler: () => undefined }));
      jest.doMock('../refresh', () => ({ refreshInBackground: async (options: unknown) => { order.push(`refresh ${JSON.stringify(options)}`); } }));
      jest.doMock('../services', () => ({
        BACKGROUND_TASK: 'task', care: {}, background: {}, credentials: { tokens: () => ({}) }, connection: { online: () => online },
        readNetworkNow: () => { order.push('read'); online = after; },
      }));
      jest.doMock('../session/start', () => ({ reconcileStart: () => undefined }));
      jest.doMock('../App', () => ({ __esModule: true, default: () => null }));
      require('../../index');
    });
    await task!()();
    expect({ before, after, order }).toEqual({ before, after, order: ['read', `refresh {"join":${join}}`] });
  }
});
