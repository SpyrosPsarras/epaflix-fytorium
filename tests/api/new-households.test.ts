import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createApiHarness } from './harness';
import { fixturePlant } from '../plant-fixture';

type Harness = ReturnType<typeof createApiHarness>;
type Login = Awaited<ReturnType<Harness['login']>>;
const room = { location: 'indoor', light: 'part_sun', humidity: 'normal', grow_light: false, draft: false };
const [up, down] = readFileSync('migrations/20261231110000_several_households.sql', 'utf8').split('-- migrate:down');
const location = (login: Login) => login.callback.headers.get('location');
async function me(login: Login) { return (await login.request('/api/me')).json(); }
async function invite(owner: Login, role = 'family', plant_ids: string[] = []): Promise<{ id: string; token: string }> {
  const response = await owner.request('/api/household/invites', 'POST', { role, plant_ids });
  expect(response.status).toBe(201);
  const { id, link } = await response.json();
  return { id, token: link.split('/').at(-1) };
}
async function addPlant(owner: Login, nickname: string) {
  const site = await (await owner.request('/api/sites', 'POST', { ...room, name: nickname + ' room' })).json();
  const search = await (await owner.request('/api/species/search?q=Testoria%20lucida')).json();
  const response = await owner.request('/api/plants', 'POST', { ...fixturePlant, nickname, site_id: site.id, search_id: search.search_id, gbif_key: 910001 });
  expect(response.status).toBe(201);
  return (await response.json()).id as string;
}
function database(harness: Harness) {
  let pool: pg.Pool;
  beforeAll(() => { pool = new pg.Pool({ connectionString: harness.postgres.getConnectionUri() }); pool.on('error', () => {}); });
  afterAll(async () => { await pool?.end(); });
  return {
    connect: () => pool.connect(),
    rows: async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows,
    households: async () => (await pool.query('SELECT * FROM households ORDER BY id')).rows,
    member: async (subject: string) => (await pool.query('SELECT * FROM members WHERE subject = $1', [subject])).rows,
  };
}

describe('NEW_HOUSEHOLDS off', () => {
  const harness = createApiHarness();
  const db = database(harness);

  test('only the first account gets a household, the server\'s own', async () => {
    const owner = await harness.login();
    expect(await me(owner)).toMatchObject({ member: { role: 'owner' } });
    const households = await db.households();
    expect(households).toEqual([expect.objectContaining({ is_server: true })]);
    expect(location(await harness.login('synthetic-stranger'))).toBe('/auth/not-member');
    expect((await harness.appLogin('synthetic-stranger')).location.searchParams.get('error')).toBe('not_member');
    expect(await db.households()).toEqual(households);
    expect(await db.member('synthetic-stranger')).toEqual([]);
  });

  test('the migration marks the existing household and can be rolled back', async () => {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(down);
      await client.query(up);
      expect((await client.query('SELECT is_server FROM households')).rows).toEqual([{ is_server: true }]);
    } finally { await client.query('ROLLBACK'); client.release(); }
  });

  test('only the exact value true turns new households on', async () => {
    await harness.restartApp({ NEW_HOUSEHOLDS: 'TRUE' });
    expect(location(await harness.login('synthetic-stranger'))).toBe('/auth/not-member');
    expect(await db.households()).toHaveLength(1);
  });
});

describe('NEW_HOUSEHOLDS on', () => {
  const harness = createApiHarness({ appEnv: { NEW_HOUSEHOLDS: 'true' } });
  const db = database(harness);
  let server: Login;
  let serverHousehold: string;
  beforeAll(async () => {
    // The default fake has no such item, which counts as a failed fetch and retries for minutes.
    harness.setNames('wikidata', { entities: { Q910001: { id: 'Q910001', labels: {} } } });
    server = await harness.login();
    serverHousehold = (await me(server)).household.id;
  });

  test('the owner of the server\'s household cannot leave it, even when it is empty', async () => {
    const other = await harness.login('synthetic-other-owner');
    const { token } = await invite(other);
    const before = [await db.households(), await db.member('synthetic-owner')];
    expect(location(await harness.login('synthetic-owner', {}, token))).toBe('/auth/not-member');
    expect([await db.households(), await db.member('synthetic-owner')]).toEqual(before);
    expect(before[0].find(row => row.id === serverHousehold)).toMatchObject({ is_server: true });
  });

  test('a new account owns its own empty household', async () => {
    const login = await harness.login('synthetic-new-owner');
    expect(location(login)).toBe('/');
    const identity = await me(login);
    expect(identity.member.role).toBe('owner');
    expect(Object.keys(identity.household).sort()).toEqual(['id', 'name', 'owner_name']);
    expect(identity.household.id).not.toBe(serverHousehold);
    expect(await (await login.request('/api/plants')).json()).toEqual([]);
    expect((await db.households()).find(row => row.id === identity.household.id)).toMatchObject({ is_server: false });
    expect((await me(await harness.login('synthetic-new-owner'))).household.id).toBe(identity.household.id);
  });

  test('a new Android account owns its own household', async () => {
    const login = await harness.appLogin('synthetic-new-android');
    expect(login.code).toEqual(expect.any(String));
    const [member] = await db.member('synthetic-new-android');
    expect(member.role).toBe('owner');
    expect(member.household_id).not.toBe(serverHousehold);
  });

  test('two simultaneous first logins create one household', async () => {
    const before = (await db.households()).length;
    const logins = await Promise.all([harness.login('synthetic-twice'), harness.login('synthetic-twice')]);
    expect(logins.map(location)).toEqual(['/', '/']);
    expect(await db.households()).toHaveLength(before + 1);
    expect(await db.member('synthetic-twice')).toHaveLength(1);
  });

  test.each(['family', 'sitter'])('someone who logged in too early can still accept a %s invite', async role => {
    const subject = 'synthetic-early-' + role;
    const early = await harness.login(subject);
    const old = await me(early);
    // A revoked invite is not data worth keeping.
    expect((await early.request('/api/household/invites/' + (await invite(early)).id, 'DELETE')).status).toBe(204);
    expect((await early.request('/api/notifications/settings', 'PUT', { reminder_time: '09:00', reminders_enabled: false, weather_alerts_enabled: false, completion_notices_enabled: true })).status).toBe(200);
    const plant = await addPlant(server, 'Synthetic shared ' + role);
    const { token } = await invite(server, role, role === 'sitter' ? [plant] : []);
    const moved = await harness.login(subject, {}, token);
    expect(location(moved)).toBe('/');
    expect(await me(moved)).toMatchObject({ member: { id: old.member.id, role }, household: { id: serverHousehold } });
    expect((await moved.request('/api/plants/' + plant)).status).toBe(200);
    expect(await (await moved.request('/api/notifications/settings')).json()).toMatchObject({ completion_notices_enabled: false });
    expect(await db.rows('SELECT id FROM households WHERE id = $1', [old.household.id])).toEqual([]);
    // The session from the early login follows the member and gets no owner rights.
    expect(await me(early)).toMatchObject({ member: { role }, household: { id: serverHousehold } });
    expect((await early.request('/api/household/members')).status).toBe(403);
    expect(location(await harness.login('synthetic-replay-' + role, {}, token))).toBe('/auth/not-member');
  });

  const site = `INSERT INTO sites (household_id, name, location, light, humidity, grow_light, draft)
    VALUES ($1, 'Synthetic kept room', 'indoor', 'part_sun', 'normal', false, false)`;
  const kept: Record<string, (login: Login, household: string) => Promise<unknown>> = {
    'a site': (_, household) => db.rows(site, [household]),
    'a plant': login => addPlant(login, 'Synthetic kept fern'),
    'a pending invite': login => invite(login),
    'a second member': async login => expect(location(await harness.login('synthetic-second-member', {}, (await invite(login)).token))).toBe('/'),
    'a removed member': async login => {
      const second = await harness.login('synthetic-removed-second', {}, (await invite(login)).token);
      expect((await login.request('/api/household/members/' + (await me(second)).member.id, 'DELETE')).status).toBe(204);
    },
    'an import review': (_, household) => db.rows("INSERT INTO import_staging (household_id, planta_plant_id, mapped, candidates, status) VALUES ($1, 'synthetic-import', '{}', '[]', 'review')", [household]),
    'a care override': (_, household) => db.rows("INSERT INTO care_overrides (household_id, gbif_key, field, value, updated_at) SELECT $1, gbif_key, 'synthetic', '1', now() FROM species LIMIT 1", [household]),
  };
  test.each(Object.keys(kept))('a household with %s is never deleted by an invite', async name => {
    const subject = 'synthetic-keeps-' + name.replaceAll(' ', '-');
    const login = await harness.login(subject);
    const household = (await me(login)).household.id;
    await kept[name](login, household);
    const { id, token } = await invite(server);
    const state = async () => [await db.households(), await db.rows('SELECT * FROM members ORDER BY id'), await db.rows('SELECT * FROM household_invites ORDER BY id'),
      await db.rows('SELECT * FROM sites ORDER BY id'), await db.rows('SELECT * FROM plants ORDER BY id'), await db.rows('SELECT * FROM import_staging ORDER BY id'), await db.rows('SELECT * FROM care_overrides')];
    const before = await state();
    expect(location(await harness.login(subject, {}, token))).toBe('/auth/not-member');
    expect(await state()).toEqual(before);
    expect(await db.rows('SELECT consumed_at FROM household_invites WHERE id = $1', [id])).toEqual([{ consumed_at: null }]);
    expect((await me(login)).household.id).toBe(household);
  });

  test('a write that is still running when the invite is opened keeps its household', async () => {
    const login = await harness.login('synthetic-racing');
    const { member, household } = await me(login);
    const { token } = await invite(server);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(site, [household.id]);
      const accepting = harness.login('synthetic-racing', {}, token);
      await expect.poll(async () => (await db.rows('SELECT pid FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid)) > 0')).length, { timeout: 8000 }).toBe(1);
      // Care writes reference the member after the household. This must not deadlock with the waiting login.
      await client.query('SELECT id FROM members WHERE id = $1 FOR KEY SHARE', [member.id]);
      await client.query('COMMIT');
      expect(location(await accepting)).toBe('/auth/not-member');
    } finally { client.release(true); }
    expect(await db.rows('SELECT name FROM sites WHERE household_id = $1', [household.id])).toEqual([{ name: 'Synthetic kept room' }]);
    expect((await me(login)).household.id).toBe(household.id);
  });

  test('a removed member needs a new invite and gets no household', async () => {
    const family = await harness.login('synthetic-removed', {}, (await invite(server)).token);
    expect((await server.request('/api/household/members/' + (await me(family)).member.id, 'DELETE')).status).toBe(204);
    const before = await db.households();
    expect(location(await harness.login('synthetic-removed'))).toBe('/auth/not-member');
    const other = await harness.login('synthetic-other-owner');
    expect(location(await harness.login('synthetic-removed', {}, (await invite(other)).token))).toBe('/auth/not-member');
    expect(await db.households()).toEqual(before);
  });

  test('only the server\'s household edits shared species names', async () => {
    const path = '/api/species/910001/names';
    const names = () => db.rows('SELECT * FROM species_names ORDER BY id');
    await addPlant(server, 'Synthetic named fern');
    const other = await harness.login('synthetic-other-owner');
    await addPlant(other, 'Synthetic other fern');
    const otherFamily = await harness.login('synthetic-other-family', {}, (await invite(other)).token);
    const family = await harness.login('synthetic-server-family', {}, (await invite(server)).token);
    const added = await server.request(path, 'POST', { name: 'Synthetic ownerleaf', language: 'en' });
    expect(added.status).toBe(201);
    const { id } = await added.json();
    // Wait for the background sources, so only the refused calls could change the names below.
    await expect.poll(async () => (await (await server.request('/api/species/910001')).json()).name_fetch_needed, { timeout: 20000 }).toBe(false);
    const before = await names();
    for (const login of [other, otherFamily]) {
      for (const response of [await login.request(path, 'POST', { name: 'Synthetic foreignleaf', language: 'en' }), await login.request(path + '/' + id, 'DELETE')]) {
        expect(response.status).toBe(403);
        expect((await response.json()).message).toBe("Species names are shared by the whole server. Only the server's household can change them.");
      }
    }
    expect(await names()).toEqual(before);
    const page = await (await other.request('/species/910001')).text();
    expect(page).toContain('Synthetic ownerleaf');
    expect(page).toContain('Refresh names');
    expect(page).not.toContain('Add name');
    expect(page).not.toContain('Remove');
    const ownPage = await (await family.request('/species/910001')).text();
    expect(ownPage).toContain('Add name');
    expect(ownPage).toContain('Remove Synthetic ownerleaf');
    expect((await family.request(path + '/' + id, 'DELETE')).status).toBe(204);
    const again = await family.request(path, 'POST', { name: 'Synthetic familyleaf', language: 'en' });
    expect(again.status).toBe(201);
    expect((await server.request(path + '/' + (await again.json()).id, 'DELETE')).status).toBe(204);
    expect((await other.request(path + '/refresh', 'POST')).status).toBe(202);
  });

  test('only known tables lose rows when a household is deleted', async () => {
    // A new table here needs a decision in releaseEmptyHousehold: refuse the move, or let its rows go.
    const rows = await db.rows("SELECT conrelid::regclass::text AS name FROM pg_constraint WHERE contype = 'f' AND confrelid = 'households'::regclass AND confdeltype <> 'a' ORDER BY 1");
    expect(rows.map(row => row.name)).toEqual(['care_overrides', 'weather_cache', 'weather_events']);
  });

  test('the migration refuses rollback while there is more than one household', async () => {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await expect(client.query(down)).rejects.toMatchObject({ code: '23505' });
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});
