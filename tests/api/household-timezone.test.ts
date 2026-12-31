import { afterAll, beforeAll, expect, test } from 'vitest';
import pg from 'pg';
import sharp from 'sharp';
import { fixturePlant } from '../plant-fixture';
import { createApiHarness } from './harness';

// 23:30 on 15 January in Oslo, 00:30 on 16 January in Athens.
const lateEvening = '2030-01-15T22:30:00Z';
const dates = Array.from({ length: 9 }, (_, i) => `2030-01-${13 + i}`);
const forecast = { daily: { time: dates, temperature_2m_min: dates.map(() => 10), temperature_2m_max: dates.map(() => 20), precipitation_sum: dates.map(() => 6), daylight_duration: dates.map(() => 30000) } };
const climate = { daily: { time: Array.from({ length: 12 }, (_, i) => `2000-${String(i + 1).padStart(2, '0')}-01`), temperature_2m_min: Array(12).fill(5) } };
const weatherRequests: { path: string; latitude: string | null; timezone: string | null }[] = [];
const harness = createApiHarness({ testClock: true, photos: true, appEnv: { HOUSEHOLD_TIMEZONE: 'Europe/Oslo' }, weather: url => {
  weatherRequests.push({ path: url.pathname, latitude: url.searchParams.get('latitude'), timezone: url.searchParams.get('timezone') });
  return { status: 200, body: url.pathname === '/v1/forecast' ? forecast : climate };
} });
type Login = Awaited<ReturnType<typeof harness.login>>;
type Household = { login: Login; id: string; site: string; plant: string };
let a: Household, b: Household;
let db: pg.Pool;

const clock = (at: string) => fetch(harness.base + '/__test/clock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'set', at }) });
const get = async (login: Login, path: string) => (await login.request(path)).json();
async function addPlant({ login, site }: Pick<Household, 'login' | 'site'>, fields: Record<string, unknown> = {}) {
  const search = await get(login, '/api/species/search?q=Testoria%20lucida');
  return login.request('/api/plants', 'POST', { ...fixturePlant, site_id: site, search_id: search.search_id, gbif_key: 910001, ...fields });
}
async function setUp(login: Login): Promise<Household> {
  const site = (await (await login.request('/api/sites', 'POST', { name: 'Synthetic room', location: 'indoor', light: 'part_sun', humidity: 'normal', grow_light: false, draft: false })).json()).id;
  const added = await addPlant({ login, site });
  expect(added.status).toBe(201);
  return { login, site, plant: (await added.json()).id, id: (await get(login, '/api/me')).household.id };
}
// A session lasts seven days, so a jump of the clock needs a new one.
async function loginBoth() {
  a.login = await harness.login();
  b.login = await harness.login('synthetic-athens');
}

beforeAll(async () => {
  await clock('2030-01-15T12:00:00Z');
  const owner = await harness.login();
  db = new pg.Pool({ connectionString: harness.postgres.getConnectionUri() });
  await db.query('DROP INDEX IF EXISTS households_singleton');
  const other = await db.query("INSERT INTO households (name, timezone) VALUES ('Synthetic Athens household', 'Europe/Athens') RETURNING id");
  await db.query("INSERT INTO members (household_id, issuer, subject, role) SELECT $1, issuer, 'synthetic-athens', 'owner' FROM members LIMIT 1", [other.rows[0].id]);
  a = await setUp(owner);
  b = await setUp(await harness.login('synthetic-athens'));
  await clock(lateEvening);
});
afterAll(async () => { await db?.end(); });

test('a household without a zone uses the server zone', async () => {
  expect(await get(a.login, '/api/meta')).toMatchObject({ timezone: 'Europe/Oslo', today: '2030-01-15' });
});

test('households in different zones have different days', async () => {
  expect(await get(b.login, '/api/meta')).toMatchObject({ timezone: 'Europe/Athens', today: '2030-01-16' });
  const bearer = await harness.appDevice('synthetic-athens');
  expect(await (await fetch(harness.base + '/api/meta', { headers: { authorization: 'Bearer ' + bearer.access_token } })).json()).toMatchObject({ timezone: 'Europe/Athens', today: '2030-01-16' });
  for (const [household, today, lateDays] of [[a, '2030-01-15', 0], [b, '2030-01-16', 1]] as const) {
    const tasks = await get(household.login, '/api/tasks?view=today');
    expect(tasks.today).toBe(today);
    expect(tasks.groups.water).toEqual([expect.objectContaining({ plant_id: household.plant, dueOn: '2030-01-15', lateDays })]);
  }
});

test('photo and watering dates follow the household day', async () => {
  const image = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#408040' } }).jpeg().toBuffer();
  for (const [household, status] of [[a, 422], [b, 201]] as const) {
    const form = new FormData();
    form.set('photo', new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'synthetic.jpg');
    form.set('taken_on', '2030-01-16');
    const uploaded = await fetch(harness.base + `/api/plants/${household.plant}/photos`, { method: 'POST', headers: { cookie: household.login.cookie, origin: harness.base }, body: form });
    expect(uploaded.status).toBe(status);
    expect((await addPlant(household, { last_watered_on: '2030-01-16' })).status).toBe(status);
  }
  const earlier = await (await addPlant(b, { last_watered_on: '2030-01-15' })).json();
  // Midnight in Athens, not in the server's zone.
  expect(await get(b.login, `/api/plants/${earlier.id}/history`)).toEqual([expect.objectContaining({ occurred_at: '2030-01-14T22:00:00.000Z', occurred_on: '2030-01-15' })]);
});

test('the forecast request uses the household zone', async () => {
  for (const [household, latitude] of [[a, .5], [b, .6]] as const) {
    expect((await household.login.request('/api/household/location', 'PUT', { location: { latitude, longitude: .5 } })).status).toBe(200);
  }
  expect((await a.login.request('/__test/weather-worker', 'POST')).status).toBe(200);
  const zones = Object.fromEntries(weatherRequests.filter(row => row.path === '/v1/forecast').map(row => [row.latitude, row.timezone]));
  expect(zones).toEqual({ '0.5': 'Europe/Oslo', '0.6': 'Europe/Athens' });
  expect((await get(a.login, '/api/weather')).snapshot.today).toBe('2030-01-15');
  expect((await get(b.login, '/api/weather')).snapshot.today).toBe('2030-01-16');
});

test('reminders follow the household clock and are sent once', async () => {
  const devices = [a, b].map(() => harness.push.subscribe());
  const settings = { reminder_time: '08:00', reminders_enabled: true, weather_alerts_enabled: false };
  for (const [index, household] of [a, b].entries()) {
    expect((await household.login.request('/api/notifications/subscriptions', 'POST', { ...devices[index], label: 'Synthetic phone' })).status).toBe(201);
    expect((await household.login.request('/api/notifications/settings', 'PUT', settings)).status).toBe(200);
  }
  const received = () => devices.map(device => harness.push.received.filter(row => row.endpoint === device.endpoint).length);
  const tick = async (at: string) => {
    await clock(at);
    expect((await a.login.request('/__test/push-worker', 'POST')).status).toBe(200);
    return received();
  };
  expect(await tick('2030-01-16T05:59:00Z')).toEqual([0, 0]);
  expect(await tick('2030-01-16T06:00:00Z')).toEqual([0, 1]);
  expect(await tick('2030-01-16T07:00:00Z')).toEqual([1, 1]);
  expect(await tick('2030-01-16T07:01:00Z')).toEqual([1, 1]);
  // Both zones change to summer time during the night before 31 March 2030.
  await clock('2030-03-31T04:00:00Z');
  await loginBoth();
  expect(await tick('2030-03-31T04:59:00Z')).toEqual([1, 1]);
  expect(await tick('2030-03-31T05:00:00Z')).toEqual([1, 2]);
  expect(await tick('2030-03-31T06:00:00Z')).toEqual([2, 2]);
  expect(await tick('2030-03-31T07:00:00Z')).toEqual([2, 2]);
});

test('me does not expose the zone', async () => {
  for (const household of [a, b]) expect(Object.keys((await get(household.login, '/api/me')).household).sort()).toEqual(['id', 'name', 'owner_name']);
});
