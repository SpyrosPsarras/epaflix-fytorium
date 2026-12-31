import { expect, test } from 'vitest';
import { createApiHarness } from './harness';

const harness = createApiHarness({ testClock: true });
const day = 86400000;
const clock = async (command: Record<string, unknown>) => expect((await fetch(harness.base + '/__test/clock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command) })).status).toBe(200);
const sessionCookie = (response: Response) => response.headers.getSetCookie().find(value => value.startsWith('fytorium_session='));

test('use keeps a web session for 90 more days, and 90 idle days end it', async () => {
  await clock({ action: 'set', at: '2030-01-01T00:00:00Z' });
  const owner = await harness.login();
  expect(sessionCookie(owner.callback)).toContain('Max-Age=7776000');

  await clock({ action: 'advance', milliseconds: day - 1 });
  expect(sessionCookie(await owner.request('/api/me'))).toBeUndefined();

  await clock({ action: 'advance', milliseconds: 80 * day });
  const responses = await Promise.all(Array.from({ length: 5 }, () => owner.request('/api/me')));
  expect(responses.map(response => response.status)).toEqual([200, 200, 200, 200, 200]);
  const renewals = responses.map(sessionCookie).filter(Boolean);
  expect(renewals).toHaveLength(1);
  const cookie = renewals[0];
  expect(cookie?.split(';')[0]).toBe(owner.cookie);
  for (const attribute of ['Max-Age=7776000', 'HttpOnly', 'SameSite=Lax', 'Path=/']) expect(cookie).toContain(attribute);
  expect(sessionCookie(await owner.request('/api/me'))).toBeUndefined();

  await clock({ action: 'advance', milliseconds: 90 * day - 1 });
  expect((await owner.request('/api/me')).status).toBe(200);
  await clock({ action: 'advance', milliseconds: 90 * day });
  expect((await owner.request('/api/me')).status).toBe(401);
});

test('logging out after a renewal clears the cookie and ends the session', async () => {
  const owner = await harness.login();
  await clock({ action: 'advance', milliseconds: 2 * day });
  const response = await fetch(harness.base + '/auth/logout', { method: 'POST', redirect: 'manual', headers: { cookie: owner.cookie, origin: harness.base } });
  const cookies = response.headers.getSetCookie().filter(value => value.startsWith('fytorium_session='));
  expect(cookies).toHaveLength(1);
  expect(cookies[0]).toContain('Max-Age=0');
  expect((await owner.request('/api/me')).status).toBe(401);
});
