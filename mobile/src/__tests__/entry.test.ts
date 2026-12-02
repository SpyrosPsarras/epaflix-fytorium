function load(os: 'ios' | 'android', order: string[]) {
  const tasks: { ios?: () => Promise<unknown>; android?: () => () => Promise<unknown> } = {};
  (globalThis as { ErrorUtils?: unknown }).ErrorUtils ??= {};
  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({
      AppRegistry: { registerHeadlessTask: (_name: string, make: () => () => Promise<unknown>) => { order.push('headless'); tasks.android = make; } },
      Platform: { OS: os },
    }));
    jest.doMock('expo', () => ({ registerRootComponent: () => order.push('root') }));
    jest.doMock('expo-task-manager', () => ({ defineTask: (_name: string, run: () => Promise<unknown>) => { order.push('define'); tasks.ios = run; } }));
    jest.doMock('expo-background-task', () => ({ BackgroundTaskResult: { Success: 1 } }));
    jest.doMock('../diagnostics', () => ({ record: () => undefined }));
    jest.doMock('../crash', () => ({ installCrashHandler: () => undefined }));
    jest.doMock('../wake', () => ({
      backgroundWake: async ({ readNetwork, signedIn }: { readNetwork(): Promise<void> | void; signedIn(): boolean }) => {
        await readNetwork();
        order.push(`read signedIn=${signedIn()}`);
      },
    }));
    jest.doMock('../services', () => ({
      BACKGROUND_TASK: 'task', care: {}, background: {}, credentials: { tokens: () => ({}) },
      connection: { probe: async () => { order.push('probe'); } },
      readNetworkNow: () => order.push('network'),
    }));
    jest.doMock('../session/start', () => ({ reconcileStart: ({ signedIn }: { signedIn: boolean }) => order.push(`start ${signedIn}`) }));
    jest.doMock('../App', () => ({ __esModule: true, default: () => null }));
    require('../../index');
  });
  return tasks;
}

test('iOS defines the refresh task before a signed-in start schedules it, and a wake asks Fytorium before reading', async () => {
  const order: string[] = [];
  const tasks = load('ios', order);
  expect(order).toEqual(['headless', 'define', 'start true', 'root']);
  await tasks.ios!();
  expect(order.slice(4)).toEqual(['probe', 'read signedIn=true']);
});

test('Android: a background wake reads the network from the system before reading', async () => {
  const order: string[] = [];
  const tasks = load('android', order);
  await tasks.android!()();
  expect(order.slice(3)).toEqual(['network', 'read signedIn=true']);
});
