import { afterAll, beforeAll, expect, test, vi } from 'vitest';
vi.mock('../../src/lib/server/config', () => ({ config: () => ({}) }));
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import sharp from 'sharp';
import { createApiHarness } from './harness';
import { createFakePlanta, syntheticPlant } from './planta-fake';
import { pageRoutes, routes } from './routes';
import { fixturePlant } from '../plant-fixture';

const marker = 'HOUSEHOLD-A-ONLY';
const dates = ['2030-05-30', '2030-05-31', '2030-06-01', '2030-06-02', '2030-06-03', '2030-06-04', '2030-06-05', '2030-06-06', '2030-06-07'];
const daily = { time: dates, temperature_2m_min: dates.map(() => 0), temperature_2m_max: dates.map(() => 20), precipitation_sum: dates.map(() => 6), daylight_duration: dates.map(() => 43200) };
const fake = createFakePlanta();
const harness = createApiHarness({ testClock: true, photos: true, appEnv: fake.env, weather: url =>
  url.pathname === '/v1/forecast' ? { status: 200, body: { daily } } : url.pathname === '/v1/search' ? { status: 200, body: {} } : { status: 503, body: {} } });
type Session = Awaited<ReturnType<typeof harness.login>>;
const conditions = { location: 'outdoor', light: 'part_sun', humidity: 'normal', grow_light: false, draft: false };
const pot = { pot_type: 'ceramic', pot_size_cm: 12, soil_type: 'cactus' };
const notices = { reminder_time: '09:00', reminders_enabled: false, weather_alerts_enabled: true, completion_notices_enabled: true };

let db: pg.Pool;
let image: Buffer;
// A's IDs. Household B sends them wherever a route takes an ID.
let a: { owner: Session; sitter: Session; household: string; ids: string[]; site: string; plant: string; customTask: string; photo: string; event: string; request: string;
  batch: string; invite: string; member: string; device: string; staged: string; search: string; speciesName: string; push: ReturnType<typeof harness.push.subscribe> };
let b: { owner: Session; site: string; plant: string; graveyard: string; sitter: string; search: string; push: ReturnType<typeof harness.push.subscribe> };

type Attempt = { status: number; id?: string; params?: Record<string, string>; query?: string; body?: unknown; bearer?: string };
type Case = { attempts: () => Attempt[] | Promise<Attempt[]>; shared?: string };
const own = (status = 200, body?: unknown): Case => ({ attempts: () => [{ status, body }] });
const foreign = (attempts: Case['attempts']): Case => ({ attempts });
const shared = (reason: string, status = 200, attempt: () => Partial<Attempt> = () => ({})): Case => ({ shared: reason, attempts: () => [{ status, ...attempt() }] });
const plantPage = foreign(() => [{ status: 404, id: a.plant }]);
const sitePage = foreign(() => [{ status: 404, id: a.site }]);
const request = () => ({ request_id: randomUUID() });
const photoForm = (field: string) => {
  const form = new FormData();
  form.set(field, new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'synthetic.jpg');
  return form;
};
const species = 'Species, their names and their photos are shared by the whole server.';
const careSource = 'Source care data is fetched once per species for the whole server.';

// Every page and API route outside publicRoute(). The leak checks run for shared routes too.
const cases: Record<string, Case> = {
  'GET /': own(), 'GET /upcoming': own(), 'GET /members': own(), 'GET /import': own(), 'GET /settings': own(),
  'GET /settings/notifications': own(), 'GET /journal': own(),
  'GET /plants': own(), 'GET /plants/new': own(), 'GET /plants/graveyard': own(),
  'GET /plants/[id]': plantPage, 'GET /plants/[id]/settings': plantPage, 'GET /plants/[id]/updates': plantPage,
  'GET /plants/[id]/repot': plantPage, 'GET /plants/[id]/species': plantPage,
  'GET /sites': own(), 'GET /sites/new': own(), 'GET /sites/[id]': sitePage, 'GET /sites/[id]/edit': sitePage,
  'GET /species/[gbifKey]': own(), 'GET /species/unmatched': own(),

  'DELETE /__test/care-quota/[source]': shared('Request counts belong to the server\'s source accounts.'),
  'POST /api/app/logout': foreign(async () => [{ status: 204, bearer: (await harness.appDevice('synthetic-household-b')).access_token }]),
  'POST /api/care-events/[id]/undo': foreign(() => [{ status: 404, id: a.event }]),
  'GET /api/choices': shared('Fixed lists from the source code.'),
  'GET /api/custom-tasks': foreign(() => [{ status: 200 }, { status: 404, query: '?plant_id=' + a.plant }, { status: 404, query: '?site_id=' + a.site }]),
  'POST /api/custom-tasks': foreign(() => [{ status: 404, body: { name: 'B task', interval_days: 7, plant_id: a.plant } }, { status: 404, body: { name: 'B task', interval_days: 7, site_id: a.site } }]),
  'GET /api/custom-tasks/[id]': foreign(() => [{ status: 404, id: a.customTask }]),
  'PUT /api/custom-tasks/[id]': foreign(() => [{ status: 404, id: a.customTask, body: { name: 'B task', interval_days: 9 } }]),
  'DELETE /api/custom-tasks/[id]': foreign(() => [{ status: 404, id: a.customTask }]),
  'GET /api/feed': own(),
  'GET /api/feed/settings': own(),
  'PUT /api/feed/settings': own(200, { late_tasks: true, current_weather: true, weather_alerts: true, plant_warnings: true }),
  'GET /api/household/invites': own(),
  'POST /api/household/invites': foreign(() => [{ status: 422, body: { role: 'sitter', plant_ids: [a.plant] } }]),
  'DELETE /api/household/invites/[id]': foreign(() => [{ status: 404, id: a.invite }]),
  'GET /api/household/members': own(),
  'PUT /api/household/members/[id]': foreign(() => [
    { status: 404, id: a.member, body: { plant_ids: [] } }, { status: 404, id: a.member, body: { role: 'family' } },
    { status: 422, id: b.sitter, body: { plant_ids: [a.plant] } }, { status: 422, id: b.sitter, body: { role: 'sitter', plant_ids: [a.plant] } },
  ]),
  'DELETE /api/household/members/[id]': foreign(() => [{ status: 404, id: a.member }]),
  'GET /api/household/location': own(),
  'PUT /api/household/location': own(200, { location: { latitude: .25, longitude: .25, label: 'B place' } }),
  'GET /api/household/location/search': shared('Place names come from Open-Meteo and are not stored.', 200, () => ({ query: '?q=Testville' })),
  'GET /api/identification': shared('The daily photo identification limit is one count for the whole server.'),
  'POST /api/identification': foreign(() => [{ status: 200, body: photoForm('images') }]),
  'GET /api/import/planta': own(),
  'POST /api/import/planta': foreign(() => [{ status: 200, body: { code: fake.code } }]),
  'PUT /api/import/planta/[id]': foreign(() => [{ status: 404, id: a.staged, body: { skip: true } }]),
  'GET /api/import/planta/[id]/cover': foreign(() => [{ status: 404, id: a.staged }]),
  'POST /api/import/planta/[id]/suggestion': foreign(() => [{ status: 404, id: a.staged }]),
  'POST /api/import/planta/commit': own(),
  'GET /api/journal': own(),
  'GET /api/me': own(),
  'GET /api/meta': own(),
  'GET /api/notifications/key': shared('One public push key for the whole server.'),
  'GET /api/notifications/settings': own(),
  'PUT /api/notifications/settings': own(200, notices),
  'GET /api/notifications/subscriptions': own(),
  'POST /api/notifications/subscriptions': foreign(async () => [{ status: 409, body: a.push },
    { status: 409, body: { transport: 'fcm', token: 'synthetic-phone-a' }, bearer: (await harness.appDevice('synthetic-household-b')).access_token }]),
  'PATCH /api/notifications/subscriptions/[id]': foreign(() => [{ status: 404, id: a.device, body: { enabled: false } }]),
  'DELETE /api/notifications/subscriptions/[id]': foreign(() => [{ status: 404, id: a.device }]),
  'POST /api/notifications/test': own(),
  'DELETE /api/photos/[id]': foreign(() => [{ status: 404, id: a.photo }]),
  'GET /api/photos/[id]/[variant]': foreign(() => ['thumb', 'display', 'original'].map(variant => ({ status: 404, id: a.photo, params: { variant } }))),
  'PUT /api/photos/[id]/cover': foreign(() => [{ status: 404, id: a.photo }]),
  'GET /api/plants': foreign(() => [{ status: 200 }, { status: 200, query: '?status=graveyard' }, { status: 200, query: '?site_id=' + a.site }]),
  'POST /api/plants': foreign(() => [
    { status: 422, body: { ...fixturePlant, site_id: a.site, search_id: b.search, gbif_key: 910001 } },
    { status: 422, body: { ...fixturePlant, site_id: b.site, search_id: a.search, gbif_key: 910001 } },
  ]),
  'GET /api/plants/count': own(),
  'GET /api/plants/[id]': plantPage,
  'PUT /api/plants/[id]': foreign(() => [{ status: 404, id: a.plant, body: { ...fixturePlant, site_id: b.site } }, { status: 422, id: b.plant, body: { ...fixturePlant, site_id: a.site } }]),
  'DELETE /api/plants/[id]': foreign(() => [{ status: 404, id: a.plant, body: { confirm_name: marker + ' fern' } }]),
  'GET /api/plants/[id]/care-settings': plantPage,
  'PUT /api/plants/[id]/care-settings': foreign(() => [{ status: 404, id: a.plant, body: { customIntervals: { water: 5 } } }]),
  'POST /api/plants/[id]/graveyard': plantPage,
  'GET /api/plants/[id]/history': plantPage,
  'GET /api/plants/[id]/photos': plantPage,
  'POST /api/plants/[id]/photos': foreign(() => [{ status: 404, id: a.plant, body: photoForm('photo') }]),
  'POST /api/plants/[id]/repot': foreign(() => [{ status: 404, id: a.plant, body: { ...pot, ...request() } }, { status: 409, id: b.plant, body: { ...pot, request_id: a.request } }]),
  'POST /api/plants/[id]/restore': foreign(() => [{ status: 404, id: a.plant, body: { site_id: b.site } }, { status: 422, id: b.graveyard, body: { site_id: a.site } }]),
  'POST /api/plants/[id]/species': foreign(() => [{ status: 404, id: a.plant, body: { search_id: b.search, gbif_key: 910001 } }, { status: 422, id: b.plant, body: { search_id: a.search, gbif_key: 910001 } }]),
  'PUT /api/plants/[id]/species': foreign(() => [{ status: 404, id: a.plant, body: { search_id: b.search, gbif_key: 910001 } }, { status: 422, id: b.plant, body: { search_id: a.search, gbif_key: 910001 } }]),
  'GET /api/plants/[id]/species-changes': plantPage,
  'GET /api/plants/[id]/tasks': plantPage,
  'POST /api/plants/[id]/tasks/[taskType]/[action]': foreign(() => [
    ...['complete', 'snooze', 'skip'].map(action => ({ status: 404, id: a.plant, params: { action }, body: request() })),
    { status: 404, id: b.plant, params: { taskType: a.customTask }, body: request() },
    { status: 409, id: b.plant, body: { request_id: a.request } },
  ]),
  'POST /api/plants/[id]/tasks/complete-all': foreign(() => [{ status: 404, id: a.plant, body: request() }, { status: 409, id: b.plant, body: { request_id: a.request } }]),
  'GET /api/plants/[id]/weather': plantPage,
  'GET /api/sites': own(),
  // Site names are unique per household, so A's name in lower case is free for B.
  'POST /api/sites': own(201, { ...conditions, name: marker.toLowerCase() + ' terrace' }),
  'GET /api/sites/[id]': sitePage,
  'PUT /api/sites/[id]': foreign(() => [{ status: 404, id: a.site, body: { ...conditions, name: 'B renamed' } }]),
  'DELETE /api/sites/[id]': sitePage,
  'GET /api/species': shared(species),
  'GET /api/species/search': shared(species, 200, () => ({ query: '?q=Testoria%20lucida' })),
  'GET /api/species/unmatched': own(),
  'GET /api/species/[gbifKey]': shared(species),
  'GET /api/species/[gbifKey]/photo': shared(species, 404),
  'GET /api/species/[gbifKey]/photo/credit': shared(species),
  'GET /api/species/[gbifKey]/care': own(),
  'PUT /api/species/[gbifKey]/care/overrides/[field]': own(200, { value: 9 }),
  'DELETE /api/species/[gbifKey]/care/overrides/[field]': own(204),
  'POST /api/species/[gbifKey]/care/refresh': shared(careSource, 202),
  'POST /api/species/[gbifKey]/care/retry-match': shared(careSource, 409),
  'POST /api/species/[gbifKey]/names': shared(species, 201, () => ({ body: { name: 'Shared glow', language: 'en' } })),
  'DELETE /api/species/[gbifKey]/names/[id]': shared(species, 204, () => ({ id: a.speciesName })),
  'POST /api/species/[gbifKey]/names/refresh': shared(species, 202),
  'GET /api/species/[gbifKey]/outdoor-months': own(),
  'POST /api/task-batches/[id]/undo': foreign(() => [{ status: 404, id: a.batch }]),
  'GET /api/tasks': foreign(() => [{ status: 200 }, { status: 200, query: '?view=upcoming' }]),
  'POST /api/tasks/[taskType]/complete-all': foreign(() => [{ status: 200, body: request() }, { status: 404, params: { taskType: a.customTask }, body: request() }, { status: 409, body: { request_id: a.request } }]),
  'GET /api/tasks/settings': own(),
  'PUT /api/tasks/settings': own(200, { sort: 'task', filter: 'all', show_completed: true }),
  'GET /api/weather': own(),
  // A has recent rain and outdoor plants. B has neither.
  'POST /api/weather/rain/water': foreign(() => [{ status: 409, body: request() }]),
};

async function ok(response: Response, status = 200) {
  expect(response.status, response.url).toBe(status);
  return response.json();
}
const token = (invite: { link: string }) => invite.link.split('/').at(-1);
const search = async (session: Session, query: string) => (await ok(await session.request('/api/species/search?q=' + encodeURIComponent(query)))).search_id as string;

// Rows of A in every table with a household or member column, and A's stored photo objects.
async function dataOfA() {
  const { rows: columns } = await db.query<{ table: string; column: string }>(`SELECT table_name AS table, min(column_name) AS column
    FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name)
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND column_name IN ('household_id', 'member_id') GROUP BY table_name ORDER BY table_name`);
  const tables: Record<string, unknown[]> = { households: (await db.query('SELECT * FROM households WHERE id = $1', [a.household])).rows };
  for (const { table, column } of columns) {
    const owner = column === 'household_id' ? '$1' : 'SELECT id FROM members WHERE household_id = $1';
    tables[table] = (await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE ${column} IN (${owner}) ORDER BY to_jsonb(t)::text`, [a.household])).rows.map(({ row }) => row);
  }
  const photos: string[] = [];
  for await (const object of harness.storage.listObjectsV2(harness.bucket, `photos/${a.household}/`, true)) photos.push(object.name + ' ' + object.etag);
  return { tables, photos: photos.sort(), householdTables: columns.filter(({ column }) => column === 'household_id').map(({ table }) => table) };
}
let before: Awaited<ReturnType<typeof dataOfA>>;

beforeAll(async () => {
  await ok(await fetch(harness.base + '/__test/clock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'set', at: '2030-06-01T12:00:00Z' }) }));
  db = new pg.Pool({ connectionString: harness.postgres.getConnectionUri() });
  image = await sharp({ create: { width: 80, height: 60, channels: 3, background: '#408040' } }).jpeg().toBuffer();
  harness.setGbifMatch('Testoria migrans', { usageKey: 910002, scientificName: 'Testoria migrans Inventor', canonicalName: 'Testoria migrans', rank: 'SPECIES', kingdom: 'Plantae', matchType: 'EXACT', confidence: 99 });
  harness.setGbifMatch(marker + ' unknown', { matchType: 'NONE' });

  // The app login resets the member's name, so it comes before the named browser login.
  const phone = await harness.appDevice();
  const owner = await harness.login('synthetic-owner', { name: marker + ' owner' });
  const household = (await ok(await owner.request('/api/me'))).household.id as string;
  const site = (await ok(await owner.request('/api/sites', 'POST', { ...conditions, name: marker + ' terrace' }), 201)).id;
  const receipt = await search(owner, 'Testoria lucida');
  const plant = (await ok(await owner.request('/api/plants', 'POST', { ...fixturePlant, site_id: site, search_id: receipt, gbif_key: 910001, nickname: marker + ' fern' }), 201)).id;
  await ok(await owner.request('/api/plants', 'POST', { ...fixturePlant, site_id: site, search_id: receipt, gbif_key: 910001 }), 201);
  await ok(await owner.request(`/api/plants/${plant}/care-settings`, 'PUT', { customIntervals: { fertilize: 20 } }));
  await ok(await owner.request('/api/species/910001/care/overrides/wateringIntervalDays', 'PUT', { value: 4 }));
  const speciesName = (await ok(await owner.request('/api/species/910001/names', 'POST', { name: 'Shared lamp', language: 'en' }), 201)).id;
  const customTask = (await ok(await owner.request('/api/custom-tasks', 'POST', { plant_id: plant, name: marker + ' task', interval_days: 7 }), 201)).id;
  const form = photoForm('photo');
  form.set('note', marker + ' note');
  const photo = (await ok(await fetch(harness.base + `/api/plants/${plant}/photos`, { method: 'POST', headers: { cookie: owner.cookie, origin: harness.base }, body: form }), 201)).id;
  const requestId = randomUUID();
  const event = (await ok(await owner.request(`/api/plants/${plant}/tasks/water/complete`, 'POST', { request_id: requestId }))).event.id;
  await ok(await owner.request('/api/household/location', 'PUT', { location: { latitude: .5, longitude: .5, label: marker + ' place' } }));
  await ok(await owner.request('/__test/weather-worker', 'POST'));
  const batch = (await ok(await owner.request('/api/weather/rain/water', 'POST', { request_id: randomUUID() }))).batchId;
  const joined = await ok(await owner.request('/api/household/invites', 'POST', { role: 'sitter', plant_ids: [plant] }), 201);
  const sitter = await harness.login('synthetic-sitter-a', { name: marker + ' sitter' }, token(joined));
  const member = (await ok(await sitter.request('/api/me'))).member.id;
  const invite = (await ok(await owner.request('/api/household/invites', 'POST', { role: 'sitter', plant_ids: [plant] }), 201)).id;
  const pushA = harness.push.subscribe();
  const device = (await ok(await owner.request('/api/notifications/subscriptions', 'POST', { ...pushA, label: marker + ' browser' }), 201)).id;
  await ok(await fetch(harness.base + '/api/notifications/subscriptions', { method: 'POST', headers: { authorization: 'Bearer ' + phone.access_token, 'content-type': 'application/json' }, body: JSON.stringify({ transport: 'fcm', token: 'synthetic-phone-a' }) }), 201);
  await ok(await owner.request('/api/notifications/settings', 'PUT', notices));

  // The committed import becomes a graveyard plant with a species change. The next import stays in review.
  const imported = { ...syntheticPlant('synthetic-isolation-1', marker + ' import'), site: { name: marker + ' alcove' } };
  const review = { ...syntheticPlant('synthetic-isolation-2', marker + ' review'), site: { name: marker + ' alcove' },
    names: { custom: marker + ' review', scientific: marker + ' unknown', variety: marker + ' stripe' }, image: { url: 'https://images.invalid/cover.jpg' } };
  fake.setPlants([imported]);
  await ok(await owner.request('/api/import/planta', 'POST', { code: fake.code }));
  const committed = (await ok(await owner.request('/api/import/planta/commit', 'POST')))[0].plant_id;
  await ok(await owner.request(`/api/plants/${committed}/species`, 'PUT', { search_id: await search(owner, 'Testoria migrans'), gbif_key: 910002 }));
  await ok(await owner.request(`/api/plants/${committed}/graveyard`, 'POST'));
  fake.setPlants([imported, review]);
  const rows: { id: string; status: string }[] = await ok(await owner.request('/api/import/planta', 'POST', { code: fake.code }));
  const staged = rows.find(row => row.status === 'review')!.id;
  // A stored thumbnail makes the cover readable without an image host, so only the household check refuses it.
  await db.query('UPDATE import_staging SET cover_thumbnail = $1 WHERE id = $2', [image, staged]);
  expect((await owner.request(`/api/import/planta/${staged}/cover`)).status).toBe(200);
  // B imports the same Planta plant ID.
  fake.setPlants([syntheticPlant('synthetic-isolation-1', 'B import')]);

  // Works before and after the server allows new households at login.
  await db.query('DROP INDEX IF EXISTS households_singleton');
  const other = (await db.query("INSERT INTO households (name) VALUES ('Synthetic household B') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO members (household_id, issuer, subject, role) SELECT $1, issuer, 'synthetic-household-b', 'owner' FROM members WHERE household_id = $2 LIMIT 1", [other, household]);
  const ownerB = await harness.login('synthetic-household-b', { name: 'B owner' });
  const siteB = (await ok(await ownerB.request('/api/sites', 'POST', { ...conditions, name: 'B room', location: 'indoor' }), 201)).id;
  const searchB = await search(ownerB, 'Testoria lucida');
  const plantB = (await ok(await ownerB.request('/api/plants', 'POST', { ...fixturePlant, site_id: siteB, search_id: searchB, gbif_key: 910001 }), 201)).id;
  const graveyard = (await ok(await ownerB.request('/api/plants', 'POST', { ...fixturePlant, site_id: siteB, search_id: searchB, gbif_key: 910001, nickname: 'B retired' }), 201)).id;
  await ok(await ownerB.request(`/api/plants/${graveyard}/graveyard`, 'POST'));
  const inviteB = await ok(await ownerB.request('/api/household/invites', 'POST', { role: 'sitter', plant_ids: [plantB] }), 201);
  const sitterB = await harness.login('synthetic-sitter-b', { name: 'B sitter' }, token(inviteB));
  const pushB = harness.push.subscribe();
  await ok(await ownerB.request('/api/notifications/subscriptions', 'POST', { ...pushB, label: 'B browser' }), 201);
  await ok(await ownerB.request('/api/notifications/settings', 'PUT', notices));
  b = { owner: ownerB, site: siteB, plant: plantB, graveyard, sitter: (await ok(await sitterB.request('/api/me'))).member.id, search: searchB, push: pushB };

  a = { owner, sitter, household, ids: [], site, plant, customTask, photo, event, request: requestId, batch, invite, member, device, staged, search: receipt, speciesName, push: pushA };
  before = await dataOfA();
  a.ids = [...new Set(JSON.stringify(before.tables).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g))];
}, 300000);
afterAll(async () => { await db?.end(); });

test('every policy route has a case', () => {
  const actual = [...pageRoutes.map(route => 'GET ' + route), ...routes.map(({ route, method }) => method + ' ' + route)].sort();
  expect(Object.keys(cases).sort()).toEqual(actual);
});

test('household A has data in every household table', () => {
  for (const table of before.householdTables) expect(before.tables[table], 'Add data of A to ' + table).not.toEqual([]);
  expect(before.photos).toHaveLength(2);
  for (const id of [a.site, a.plant, a.customTask, a.photo, a.event, a.batch, a.invite, a.member, a.device, a.staged]) expect(a.ids).toContain(id);
});

test('counts and weather leave out the other household', async () => {
  const read = async (path: string) => ok(await b.owner.request(path));
  expect(await read('/api/plants/count')).toEqual({ count: 1 });
  expect(await read('/api/plants?count=true')).toEqual({ count: 1 });
  expect(await read('/api/plants?count=true&status=graveyard')).toEqual({ count: 1 });
  expect(await read('/api/plants?count=true&site_id=' + a.site)).toEqual({ count: 0 });
  expect(await read('/api/sites')).toEqual([expect.objectContaining({ id: b.site, plant_count: 1 })]);
  // A also has a plant of this species without a nickname.
  expect((await read('/api/species/910001')).names).toContainEqual(expect.objectContaining({ id: a.speciesName, renamed_plant_count: 1 }));
  expect(await read('/api/weather')).toMatchObject({ locationSet: false, current: null, rain: null, lastRainBatch: null, alerts: [], events: [] });
  // The same reads for A show there was something to leak.
  expect(await ok(await a.owner.request('/api/weather'))).toMatchObject({ locationSet: true, rain: { plantCount: 2 }, alerts: [expect.anything(), expect.anything()] });
});

test.each(Object.entries(cases))('B cannot reach A through %s', async (key, { attempts }) => {
  const [method, route] = key.split(' ');
  const start = await dataOfA();
  for (const { status, id, params, query, body, bearer } of await attempts()) {
    const values: Record<string, string> = { gbifKey: '910001', taskType: 'water', action: 'complete', field: 'wateringIntervalDays', source: 'perenual', ...params, ...(id ? { id } : {}) };
    const path = route.replace(/\[(\w+)\]/g, (_, name: string) => {
      if (!values[name]) throw new Error(`${key} needs a value for ${name}`);
      return values[name];
    });
    const form = body instanceof FormData;
    const sent = path + (query ?? '') + (form ? '' : JSON.stringify(body) ?? '');
    const options = { method, redirect: 'manual', headers: { ...(bearer ? { authorization: 'Bearer ' + bearer } : { cookie: b.owner.cookie }), origin: harness.base, ...(form ? {} : { 'content-type': 'application/json' }) },
      body: form ? body : body === undefined ? undefined : JSON.stringify(body) } as const;
    const response = await fetch(harness.base + path + (query ?? ''), options);
    expect.soft(response.status, sent).toBe(status);
    const texts = [await response.text()];
    // Client navigation reads the same page data as JSON.
    if (pageRoutes.includes(route)) texts.push(await (await fetch(harness.base + path.replace(/\/$/, '') + '/__data.json', options)).text());
    for (const text of texts) {
      expect.soft(text, sent).not.toContain(marker);
      expect.soft(a.ids.filter(value => text.includes(value) && !sent.includes(value)), sent).toEqual([]);
    }
  }
  expect(await dataOfA()).toEqual(start);
});

test("A is unchanged after B's attempts", async () => {
  expect(await dataOfA()).toEqual(before);
});

test('care overrides stay in their household', async () => {
  const interval = async (session: Session, plant: string) => (await ok(await session.request(`/api/plants/${plant}/tasks`))).water.intervalDays as number;
  const [beforeA, beforeB] = [await interval(a.owner, a.plant), await interval(b.owner, b.plant)];
  await ok(await a.owner.request('/api/species/910001/care/overrides/wateringIntervalDays', 'PUT', { value: 45 }));
  expect(await interval(a.owner, a.plant)).not.toBe(beforeA);
  expect(await interval(b.owner, b.plant)).toBe(beforeB);
  expect((await ok(await b.owner.request('/api/species/910001/care'))).profile.wateringIntervalDays.source).not.toBe('override');
});

test('notices stay in their household', async () => {
  await ok(await b.owner.request('/api/notifications/settings', 'PUT', notices));
  const sentBefore = harness.push.received.length;
  const { event } = await ok(await a.sitter.request(`/api/plants/${a.plant}/tasks/water/complete`, 'POST', request()));
  await ok(await a.owner.request('/__test/push-worker', 'POST'));
  const received = harness.push.received.slice(sentBefore);
  const tags = received.filter(row => row.endpoint === a.push.endpoint).map(row => row.payload.tag);
  expect(tags).toContain('fytorium-completion-' + event.id);
  expect(tags.some(tag => tag.startsWith('fytorium-weather-'))).toBe(true);
  expect(received.filter(row => row.endpoint === b.push.endpoint)).toEqual([]);
});
