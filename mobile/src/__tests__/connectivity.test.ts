import { createConnectivity } from '../connectivity';

function setup(answer: () => Promise<unknown>) {
  const events: string[] = [];
  const connection = createConnectivity({ request: answer, onBack: () => events.push('back'), onLost: () => events.push('lost') });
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
