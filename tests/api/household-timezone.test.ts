import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import pg from 'pg';
import sharp from 'sharp';
import { fixturePlant } from '../plant-fixture';
import { createApiHarness } from './harness';

// 23:30 on 15 January in Oslo, 00:30 on 16 January in Athens.
const lateEvening = '2030-01-15T22:30:00Z';
const dates = Array.from({ length: 9 }, (_, i) => `2030-01-${13 + i}`);
const forecast = { daily: { time: dates, temperature_2m_min: dates.map(() => 10), temperature_2m_max: dates.map(() => 20), precipitation_sum: dates.map(() => 6), daylight_duration: dates.map(() => 30000) } };
const climate = { daily: { time: Array.from({ length: 12 }, (_, i) => `2000-${String(i + 1).padStart(2, '0')}-01`), temperature_2m_min: Array(12).fill(5) } };
// Holds one kind of answer for household A, long enough to change its zone in between.
let heldPath = '';
const weatherRequests: { path: string; latitude: string | null; timezone: string | null }[] = [];
const harness = createApiHarness({ testClock: true, photos: true, appEnv: { HOUSEHOLD_TIMEZONE: 'Europe/Oslo' }, weather: url => {
  weatherRequests.push({ path: url.pathname, latitude: url.searchParams.get('latitude'), timezone: url.searchParams.get('timezone') });
  return { status: 200, delay: url.pathname === heldPath && url.searchParams.get('latitude') === '0.5' ? 3000 : 0, body: url.pathname === '/v1/forecast' ? forecast : climate };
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

const setZone = (timezone: unknown, login = a.login) => login.request('/api/household/timezone', 'PUT', { timezone });
const weatherTick = async () => expect((await a.login.request('/__test/weather-worker', 'POST')).status).toBe(200);
const cached = async (kind: string) => (await db.query('SELECT data, attempted_at, location_revision FROM weather_cache WHERE household_id = $1 AND kind = $2', [a.id, kind])).rows[0];
const openEvents = async () => (await db.query('SELECT id FROM weather_events WHERE household_id = $1 AND resolved_at IS NULL', [a.id])).rowCount;
const requestsOfA = (path: string) => weatherRequests.filter(row => row.path === path && row.latitude === '0.5');
// Changes A's zone while the held request is under way, then lets the old answer arrive.
async function changeZoneDuring(path: string, timezone: string) {
  const before = requestsOfA(path).length;
  heldPath = path;
  let finished = false;
  const tick = weatherTick().finally(() => { finished = true; });
  try {
    await vi.waitFor(() => expect(requestsOfA(path)).toHaveLength(before + 1), { timeout: 10000 });
    expect((await setZone(timezone)).status).toBe(200);
    expect(finished).toBe(false);
  } finally {
    heldPath = '';
    await tick;
  }
}

test('the owner sets the zone and today changes at once', async () => {
  await clock(lateEvening);
  await loginBoth();
  const response = await setZone('Europe/Athens');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ timezone: 'Europe/Athens' });
  expect(await get(a.login, '/api/meta')).toMatchObject({ timezone: 'Europe/Athens', today: '2030-01-16' });
  expect((await setZone('Europe/Oslo')).status).toBe(200);
  expect(await get(a.login, '/api/meta')).toMatchObject({ timezone: 'Europe/Oslo', today: '2030-01-15' });
});

test('unknown zones are refused', async () => {
  for (const timezone of ['Mars/Base', '', null, 5, 'europe/athens', '+02:00']) {
    const response = await setZone(timezone);
    expect(response.status).toBe(422);
    expect((await response.json()).message).toBe('Choose a valid time zone.');
  }
  expect((await get(a.login, '/api/meta')).timezone).toBe('Europe/Oslo');
});

test('family and sitters cannot change the zone', async () => {
  for (const role of ['family', 'sitter']) {
    const invite = await (await a.login.request('/api/household/invites', 'POST', { role, plant_ids: [] })).json();
    const member = await harness.login('synthetic-zone-' + role, {}, invite.link.split('/').at(-1));
    expect((await setZone('Europe/Athens', member)).status).toBe(403);
  }
  expect((await get(a.login, '/api/meta')).timezone).toBe('Europe/Oslo');
});

test('a zone change refreshes the forecast and keeps the climate', async () => {
  await weatherTick();
  const climateBefore = await cached('climate');
  expect(climateBefore.data).toHaveLength(12);
  expect((await cached('forecast')).data).toHaveLength(9);
  // Rain today and yesterday.
  expect(await openEvents()).toBe(2);
  // Choosing the current zone again changes nothing.
  expect((await setZone('Europe/Oslo')).status).toBe(200);
  expect((await cached('forecast')).data).toHaveLength(9);
  expect(await openEvents()).toBe(2);
  expect((await setZone('Europe/Athens')).status).toBe(200);
  expect(await cached('forecast')).toBeUndefined();
  expect(await openEvents()).toBe(0);
  expect(await cached('climate')).toEqual({ ...climateBefore, location_revision: climateBefore.location_revision + 1 });
  const climateRequests = requestsOfA('/v1/climate').length;
  await weatherTick();
  expect(requestsOfA('/v1/forecast').at(-1)!.timezone).toBe('Europe/Athens');
  expect((await cached('forecast')).data).toHaveLength(9);
  expect(requestsOfA('/v1/climate')).toHaveLength(climateRequests);
});

test('a forecast fetched for the old zone is not stored', async () => {
  // Leaves no forecast, so the next tick asks for one.
  expect((await setZone('Europe/Oslo')).status).toBe(200);
  await changeZoneDuring('/v1/forecast', 'Europe/Athens');
  expect(requestsOfA('/v1/forecast').at(-1)!.timezone).toBe('Europe/Oslo');
  expect(await cached('forecast')).toBeUndefined();
  await weatherTick();
  expect(requestsOfA('/v1/forecast').at(-1)!.timezone).toBe('Europe/Athens');
  expect((await cached('forecast')).data).toHaveLength(9);
});

test('a climate fetch interrupted by a zone change is retried', async () => {
  // A new location starts without climate data.
  for (const longitude of [.7, .5]) expect((await a.login.request('/api/household/location', 'PUT', { location: { latitude: .5, longitude } })).status).toBe(200);
  await changeZoneDuring('/v1/climate', 'Europe/Oslo');
  expect(await cached('climate')).toMatchObject({ data: null, attempted_at: null });
  const before = requestsOfA('/v1/climate').length;
  await weatherTick();
  expect(requestsOfA('/v1/climate')).toHaveLength(before + 1);
  expect((await cached('climate')).data).toHaveLength(12);
});
