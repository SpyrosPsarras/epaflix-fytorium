import { createConnectivity, metaProbe } from '../connectivity';

function setup(answer: () => Promise<unknown>) {
  const events: string[] = [];
  const connection = createConnectivity({
    request: answer, onBack: () => events.push('back'), onNetworkChanged: () => events.push('switched'),
    onStillOnline: () => events.push('still'), onLost: () => events.push('lost'),
  });
  const seen: boolean[] = [];
  connection.subscribe(() => seen.push(connection.online()));
  return { connection, events, seen };
}

test('a probe that gets any HTTP answer, even an error status, brings the network back the way a reconnect does', async () => {
  const h = setup(async () => ({ status: 503 }));
  h.connection.report(false);
  await h.connection.probe();
  expect(h.connection.online()).toBe(true);
  expect(h.events).toEqual(['lost', 'back']);
  expect(h.seen).toEqual([false, true]);
  // A NetInfo reconnect runs the same steps.
  h.connection.report(false);
  h.connection.report(true);
  expect(h.events).toEqual(['lost', 'back', 'lost', 'back']);
});

test('a 401 is an answer too: the probe sends no token and refreshes none', async () => {
  const h = setup(async () => ({ status: 401 }));
  h.connection.report(false);
  await h.connection.probe();
  expect(h.connection.online()).toBe(true);
});

test('a probe answer that comes after a newer NetInfo report changes nothing', async () => {
  let answer!: () => void;
  const h = setup(() => new Promise<void>((resolve) => { answer = resolve; }));
  h.connection.report(false);
  const probing = h.connection.probe();
  h.connection.report(true);
  h.connection.report(false);
  answer();
  await probing;
  expect(h.connection.online()).toBe(false);
  expect(h.events).toEqual(['lost', 'back', 'lost']);
});

test('a probe that gets no answer stays offline, and a probe while online asks nothing', async () => {
  const request = jest.fn(async () => { throw new Error("Can't reach Fytorium."); });
  const h = setup(request);
  await h.connection.probe();
  expect(request).not.toHaveBeenCalled();
  h.connection.report(false);
  await h.connection.probe();
  expect(h.connection.online()).toBe(false);
  expect(h.events).toEqual(['lost']);
});

test('the probe is one plain GET /api/meta through the transport, with no token and no token exchange', async () => {
  const transport = jest.fn(async () => ({ status: 401, headers: {}, body: '' }));
  await metaProbe(transport, 'https://fytorium.test', '2.0.0')();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledWith({
    method: 'GET', url: 'https://fytorium.test/api/meta', headers: { 'X-App-Version': '2.0.0', Accept: 'application/json' },
  });
});

test('the reconnect steps run when the network comes back; an online report that changes nothing runs onStillOnline', () => {
  const h = setup(async () => ({ status: 200 }));
  h.connection.report(true);
  h.connection.report(false);
  h.connection.report(true);
  h.connection.report(true);
  expect(h.events).toEqual(['still', 'lost', 'back', 'still']);
});

test('a switch to another network while online is told apart from a repeat report for the same network', () => {
  const h = setup(async () => ({ status: 200 }));
  h.connection.report(true, 'wifi');
  h.connection.report(true, 'wifi');
  h.connection.report(true, 'cellular');
  h.connection.report(true, 'cellular');
  expect(h.events).toEqual(['still', 'still', 'switched', 'still']);
});

test('an online report after an answered probe is not a switch: the offline report named no network', async () => {
  const h = setup(async () => ({ status: 200 }));
  h.connection.report(true, 'wifi');
  h.connection.report(false, 'none');
  await h.connection.probe();
  h.connection.report(true, 'wifi');
  expect(h.events).toEqual(['still', 'lost', 'back', 'still']);
});

test('Android: another default network or transport while online is a switch, the same one a repeat report', () => {
  const h = setup(async () => ({ status: 200 }));
  h.connection.defaultNetwork('100:1');
  h.connection.report(true);
  h.connection.defaultNetwork('101:1');
  h.connection.defaultNetwork('101:1');
  h.connection.defaultNetwork('101:0,4');
  h.connection.report(false);
  h.connection.defaultNetwork('102:1');
  h.connection.report(true);
  h.connection.defaultNetwork(null);
  expect(h.events).toEqual(['still', 'switched', 'still', 'switched', 'lost', 'back']);
});
