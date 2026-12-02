import type { RawResponse } from '../../modules/fytorium-native';
import { NetworkError } from '../api/client';
import { CareCache, type Member } from '../data/cache';
import { createRepository } from '../data/repository';
import { createConnectivity } from '../connectivity';
import { backgroundWake } from '../wake';
import { PhotoCache, type Disk } from '../data/photos';
import { Drafts } from '../data/drafts';
import { nodeDb } from './helpers/nodeDb';
import { matchesSearch, parsePlants } from '../shell/context';

const identity = (id: string, role: string) => JSON.stringify({ member: { id, role, display_name: 'Synthetic' }, household: { id: 'h1' } });
const task = { status: 'due', dueOn: '2026-11-27', intervalDays: 7, basedOn: [{ input: 'species', source: 'synthetic', adjustment: 'none' }] };
const tasks = (view: string) => JSON.stringify({
  today: '2026-11-27', view, settings: { sort: 'task', filter: 'all', show_completed: false },
  groups: { watering: [task] }, sections: [{ key: 'watering', label: 'Water', tasks: [task] }],
});
const plantRow = (id: string, name: string) => ({ id, display_name: name, scientific_name: 'Testoria lucida', status: 'active', pot_size_cm: null });
const TODAY = tasks('today');
const UPCOMING = tasks('upcoming');
const PLANTS = JSON.stringify([plantRow('p1', 'Synthetic fern')]);
const DETAIL = JSON.stringify(plantRow('p1', 'Synthetic fern'));
const META = '{"timezone":"Europe/Athens","minAppVersion":null}';
type Reply = Partial<RawResponse> | 'drop' | Promise<Partial<RawResponse>>;

function server() {
  const routes = new Map<string, () => Reply>();
  const seen: string[] = [];
  const api = {
    request: async (path: string, options?: { query?: Record<string, string>; binary?: boolean }) => {
      const key = path + (options?.query?.view ? `?view=${options.query.view}` : '');
      seen.push(key);
      const reply = await (routes.get(key)?.() ?? { status: 404 });
      if (reply === 'drop') throw new NetworkError("Can't reach Fytorium.");
      return { status: 200, headers: {}, body: '', ...reply } as RawResponse;
    },
  };
  return { api, seen, route: (key: string, reply: () => Reply) => routes.set(key, reply) };
}

function setup(online = true) {
  const db = nodeDb();
  const cache = new CareCache(db);
  const s = server();
  let connected = online;
  const changes: (Member | null)[] = [];
  const repository = createRepository({ api: s.api as never, cache, online: () => connected, onMemberChanged: (member) => changes.push(member), now: () => 1_000 });
  s.route('/api/me', () => ({ body: identity('m1', 'owner') }));
  s.route('/api/tasks?view=today', () => ({ body: TODAY }));
  s.route('/api/tasks?view=upcoming', () => ({ body: UPCOMING }));
  s.route('/api/plants', () => ({ body: PLANTS }));
  s.route('/api/meta', () => ({ body: META }));
  return { db, cache, repository, ...s, changes, setOnline: (value: boolean) => { connected = value; } };
}

test('a refresh caches every list for the member, and a cold start reads them back offline', async () => {
  const h = setup();
  await h.repository.refresh();
  expect(h.repository.get()).toMatchObject({ member: { id: 'm1', role: 'owner' }, today: TODAY, plants: PLANTS, lastUpdated: 1000 });
  const cold = createRepository({ api: h.api as never, cache: new CareCache(h.db), online: () => false, onMemberChanged: () => undefined });
  cold.restore();
  expect(cold.get()).toMatchObject({ member: { id: 'm1' }, upcoming: UPCOMING, offline: true });
});

test('a different member, or the same member in another role, starts an empty cache', async () => {
  const h = setup();
  await h.repository.refresh();
  await h.repository.plant('p1');
  h.route('/api/me', () => ({ body: identity('m1', 'sitter') }));
  h.route('/api/plants', () => 'drop');
  await h.repository.refresh();
  expect(h.changes).toEqual([{ id: 'm1', role: 'owner' }, { id: 'm1', role: 'sitter' }]);
  expect(h.repository.get().plants).toBeNull();
  expect(h.cache.get({ id: 'm1', role: 'sitter' }, 'plant/p1')).toBeNull();
  // Nothing of the owner's stays; the sitter's own good /api/meta is kept although the plant list failed.
  expect(h.db.all('SELECT resource FROM cached_care ORDER BY resource')).toEqual([{ resource: 'identity' }, { resource: 'meta' }]);
});

test('logout wipes the cache, and a read that returns after the wipe is ignored', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/plants', () => new Promise((resolve) => { release = resolve; }));
  const late = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  h.repository.wipe();
  release({ body: JSON.stringify([plantRow('stale', 'Stale')]) });
  await late;
  expect(h.repository.get()).toMatchObject({ member: null, plants: null, busy: false });
  expect(h.db.all('SELECT * FROM cached_care')).toEqual([]);
});

test('offline versus a server that is not responding', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/me', () => ({ status: 503 }));
  await h.repository.refresh();
  expect(h.repository.get()).toMatchObject({ offline: false, serverUnavailable: true, plants: PLANTS });
  h.route('/api/me', () => 'drop');
  await h.repository.refresh();
  expect(h.repository.get()).toMatchObject({ offline: false, serverUnavailable: true });
  h.setOnline(false);
  h.repository.connectivityChanged(false);
  await h.repository.refresh();
  expect(h.repository.get()).toMatchObject({ offline: true, serverUnavailable: false, plants: PLANTS });
  h.setOnline(true);
  h.route('/api/me', () => ({ body: identity('m1', 'owner') }));
  await h.repository.refresh();
  expect(h.repository.get()).toMatchObject({ offline: false, serverUnavailable: false });
});

test('a plant page reads through the cache and shows the last copy offline', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/plants/p1', () => ({ body: DETAIL }));
  expect((await h.repository.plant('p1'))?.json).toBe(DETAIL);
  h.setOnline(false);
  expect((await h.repository.plant('p1'))?.json).toBe(DETAIL);
  await expect(h.repository.plant('../x')).rejects.toThrow('Invalid plant');
});

function memoryDisk() {
  const files = new Map<string, string>();
  let hold: Promise<void> | null = null;
  let afterWrite: (() => void) | null = null;
  const disk: Disk = {
    uri: (folder, name) => (files.has(`${folder}/${name}`) ? `file:///cache/photos/${folder}/${name}` : null),
    write: async (folder, name, base64, keep) => {
      const held = hold;
      hold = null;
      await held;
      if (!keep()) return false;
      files.set(`${folder}/${name}`, base64);
      const after = afterWrite;
      afterWrite = null;
      after?.();
      return true;
    },
    remove: (folder, name) => { files.delete(`${folder}/${name}`); },
    removeAll: () => files.clear(),
    files: () => [...files.keys()],
  };
  // The next write waits for the returned release before it finishes.
  const holdNextWrite = () => { let release!: () => void; hold = new Promise((resolve) => { release = resolve; }); return release; };
  // Runs once right after the next write has put its file in place, before the cache goes on.
  const onNextWritten = (run: () => void) => { afterWrite = run; };
  return { disk, files, holdNextWrite, onNextWritten };
}

const base64Of = (bytes: number) => Buffer.alloc(bytes, 1).toString('base64');
const owner: Member = { id: 'm1', role: 'owner' };

test('photo copies stay under the cap, oldest use first out, and none over 1 MiB', async () => {
  const db = nodeDb();
  const { disk, files } = memoryDisk();
  const s = server();
  for (const id of ['a', 'b', 'c']) s.route(`/api/photos/${id}/thumb`, () => ({ body: base64Of(400_000) }));
  s.route('/api/photos/big/display', () => ({ body: base64Of(1_048_577) }));
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner, 1_000_000);
  expect(await photos.load(owner, 'a')).toBe('file:///cache/photos/m1.owner/a.thumb.jpg');
  await photos.load(owner, 'b');
  await photos.load(owner, 'a');
  await photos.load(owner, 'c');
  expect([...files.keys()].sort()).toEqual(['m1.owner/a.thumb.jpg', 'm1.owner/c.thumb.jpg']);
  expect(photos.totalBytes()).toBe(800_000);
  expect(await photos.load(owner, 'big', 'display')).toBeNull();
  expect(files.size).toBe(2);
  await expect(photos.load(owner, '../a')).rejects.toThrow('Invalid photo');
});

test('a cached photo shows offline, a missing one does not fetch, and a wipe drops everything including a late download', async () => {
  const db = nodeDb();
  const { disk, files } = memoryDisk();
  const s = server();
  let online = true;
  let release!: () => void;
  s.route('/api/photos/a/display', () => ({ body: base64Of(10) }));
  s.route('/api/photos/late/display', () => new Promise((resolve) => { release = () => resolve({ body: base64Of(10) }); }));
  let bound: Member | null = owner;
  const photos = new PhotoCache(db, disk, s.api as never, () => online, () => bound);
  await photos.load(owner, 'a', 'display');
  online = false;
  expect(await photos.load(owner, 'a', 'display')).not.toBeNull();
  expect(await photos.load(owner, 'b', 'display')).toBeNull();
  expect(s.seen).toEqual(['/api/photos/a/display']);
  online = true;
  const late = photos.load(owner, 'late', 'display');
  await new Promise((resolve) => setImmediate(resolve));
  photos.wipe();
  release();
  expect(await late).toBeNull();
  expect(files.size).toBe(0);
  expect(db.all('SELECT * FROM photo_cache')).toEqual([]);
  bound = { id: 'm2', role: 'owner' };
  expect(await photos.load(owner, 'a', 'display')).toBeNull();
  expect(files.size).toBe(0);
});

test('drafts go with their page route and at a wipe', () => {
  const drafts = new Drafts(nodeDb());
  drafts.put('m1.owner/Plants/plant:p1/edit', { nickname: 'Fern' });
  drafts.put('m1.owner/Plants/plant:p1', { scroll: 3 });
  drafts.put('m1.owner/Plants/plant:p10', { scroll: 4 });
  drafts.removeUnder('m1.owner/Plants/plant:p1');
  expect(drafts.get('m1.owner/Plants/plant:p1/edit')).toBeNull();
  expect(drafts.get('m1.owner/Plants/plant:p10')).toEqual({ scroll: 4 });
  drafts.wipe();
  expect(drafts.get('m1.owner/Plants/plant:p10')).toBeNull();
});

test('a plant read started before a role change is dropped, even if the role changes back before it returns', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/plants/p1', () => new Promise((resolve) => { release = resolve; }));
  const late = h.repository.plant('p1');
  await new Promise((resolve) => setImmediate(resolve));
  h.route('/api/me', () => ({ body: identity('m1', 'sitter') }));
  await h.repository.refresh();
  h.route('/api/me', () => ({ body: identity('m1', 'owner') }));
  await h.repository.refresh();
  release({ body: JSON.stringify(plantRow('p1', 'Owner copy')) });
  expect(await late).toBeNull();
  expect(h.cache.get({ id: 'm1', role: 'owner' }, 'plant/p1')).toBeNull();
});

test("a failure from before a role change does not mark the new role's session", async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/plants/p1', () => new Promise((resolve) => { release = resolve; }));
  const late = h.repository.plant('p1');
  await new Promise((resolve) => setImmediate(resolve));
  h.route('/api/me', () => ({ body: identity('m1', 'sitter') }));
  await h.repository.refresh();
  release({ status: 503 });
  await late;
  expect(h.repository.get()).toMatchObject({ member: { role: 'sitter' }, serverUnavailable: false });
});

test('a 200 the lists cannot use keeps the last good copy and its time, and says Fytorium is not responding', async () => {
  const h = setup();
  await h.repository.refresh();
  let now = 2_000;
  const repository = createRepository({ api: h.api as never, cache: h.cache, online: () => true, onMemberChanged: () => undefined, now: () => now });
  const badTasks = (change: object) => JSON.stringify({ ...JSON.parse(TODAY), ...change });
  for (const [route, body] of [
    ['/api/plants', '<html>proxy</html>'], ['/api/plants', '{"rows":[]}'], ['/api/tasks?view=today', '[]'], ['/api/meta', '{}'], ['/api/me', '{}'],
    ['/api/tasks?view=today', badTasks({ sections: [null] })], ['/api/tasks?view=today', badTasks({ groups: { watering: null } })],
    ['/api/tasks?view=today', badTasks({ groups: { watering: [{ status: 'due' }] } })], ['/api/tasks?view=today', badTasks({ settings: {} })],
    ['/api/tasks?view=today', badTasks({ groups: { watering: [{ ...task, completed_event: { id: 'e1' } }] } })],
    ['/api/plants', JSON.stringify([{ id: 'p1', display_name: 'Synthetic fern' }])], ['/api/meta', '{"timezone":"Not/AZone"}'],
  ]) {
    h.route('/api/me', () => ({ body: identity('m1', 'owner') }));
    h.route('/api/plants', () => ({ body: PLANTS }));
    h.route('/api/tasks?view=today', () => ({ body: TODAY }));
    h.route('/api/meta', () => ({ body: META }));
    h.route(route, () => ({ body }));
    now += 1;
    await repository.refresh();
    expect(repository.get()).toMatchObject({ plants: PLANTS, today: TODAY, lastUpdated: 1000, serverUnavailable: true });
  }
});

test('a plant page reply the page cannot use keeps the last good copy and leaves the shared status line alone', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/plants/p1', () => ({ body: DETAIL }));
  await h.repository.plant('p1');
  const kept = h.cache.get({ id: 'm1', role: 'owner' }, 'plant/p1');
  for (const reply of ['<html>proxy</html>', '[]', '{"id":"p1"}', JSON.stringify(plantRow('p2', 'Another plant')), 503] as const) {
    h.route('/api/plants/p1', () => (typeof reply === 'number' ? { status: reply } : { body: reply }));
    expect(await h.repository.plant('p1')).toEqual(kept);
    expect(h.repository.get().serverUnavailable).toBe(false);
  }
});

test('a refresh asked for during the one in flight does not run after logout', async () => {
  const h = setup();
  let release!: () => void;
  h.route('/api/me', () => new Promise((resolve) => { release = () => resolve({ body: identity('m1', 'owner') }); }));
  const first = h.repository.refresh();
  await new Promise((resolve) => setTimeout(resolve, 0));
  void h.repository.refresh();
  h.repository.wipe();
  release();
  await first;
  expect(h.seen.filter((key) => key === '/api/me')).toHaveLength(1);
});

test('a refresh that lands after the connection went keeps its data and still shows Offline', async () => {
  const h = setup();
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/meta', () => new Promise((resolve) => { release = resolve; }));
  const refresh = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  h.setOnline(false);
  h.repository.connectivityChanged(false);
  release({ body: META });
  await refresh;
  expect(h.repository.get()).toMatchObject({ plants: PLANTS, offline: true, serverUnavailable: false });
});

test('a plant read that answers after a newer one does not replace it', async () => {
  const h = setup();
  await h.repository.refresh();
  const releases: ((reply: Partial<RawResponse>) => void)[] = [];
  h.route('/api/plants/p1', () => new Promise((resolve) => { releases.push(resolve); }));
  const older = h.repository.plant('p1');
  const newer = h.repository.plant('p1');
  await new Promise((resolve) => setImmediate(resolve));
  releases[1]({ body: JSON.stringify(plantRow('p1', 'New name')) });
  await newer;
  releases[0]({ status: 503 });
  await older;
  releases.length = 0;
  const late = h.repository.plant('p1');
  const later = h.repository.plant('p1');
  await new Promise((resolve) => setImmediate(resolve));
  releases[1]({ body: JSON.stringify(plantRow('p1', 'Newest name')) });
  await later;
  releases[0]({ body: JSON.stringify(plantRow('p1', 'Old name')) });
  await late;
  expect(JSON.parse(h.cache.get({ id: 'm1', role: 'owner' }, 'plant/p1')!.json).display_name).toBe('Newest name');
  expect(h.repository.get().serverUnavailable).toBe(false);
});

test('the plant list alone refreshes while the task lists fail', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/tasks?view=today', () => ({ status: 503 }));
  const fresh = JSON.stringify([plantRow('p1', 'Synthetic fern'), plantRow('p2', 'Synthetic ivy')]);
  h.route('/api/plants', () => ({ body: fresh }));
  await h.repository.refreshPlants();
  expect(h.repository.get()).toMatchObject({ plants: fresh, today: TODAY });
});

test('the newest plant list request wins, whichever path read it and whichever answers last', async () => {
  const h = setup();
  await h.repository.refresh();
  const lists: ((reply: Partial<RawResponse>) => void)[] = [];
  h.route('/api/plants', () => new Promise((resolve) => { lists.push(resolve); }));
  const list = (name: string) => ({ body: JSON.stringify([plantRow('p1', name)]) });
  const names = () => JSON.parse(h.repository.get().plants!)[0].display_name;

  const full = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  const alone = h.repository.refreshPlants();
  await new Promise((resolve) => setImmediate(resolve));
  lists[1](list('Newer'));
  await alone;
  lists[0](list('Older'));
  await full;
  expect(names()).toBe('Newer');
  expect(h.repository.get().today).toBe(TODAY);

  lists.length = 0;
  const first = h.repository.refreshPlants();
  await new Promise((resolve) => setImmediate(resolve));
  const second = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  lists[1](list('Newest'));
  await second;
  lists[0](list('Stale'));
  await first;
  expect(names()).toBe('Newest');
});

test('the status line follows the newest plant list answer, whichever order they come in', async () => {
  const h = setup();
  await h.repository.refresh();
  const lists: ((reply: Partial<RawResponse>) => void)[] = [];
  h.route('/api/plants', () => new Promise((resolve) => { lists.push(resolve); }));
  const ok = { body: JSON.stringify([plantRow('p1', 'Synthetic fern')]) };
  for (const [older, newer, shown] of [[{ status: 503 }, ok, false], [ok, { status: 503 }, true]] as const) {
    lists.length = 0;
    const first = h.repository.refreshPlants();
    const second = h.repository.refreshPlants();
    await new Promise((resolve) => setImmediate(resolve));
    lists[1](newer);
    await second;
    lists[0](older);
    await first;
    expect(h.repository.get().serverUnavailable).toBe(shown);
  }
});

test('a full refresh and a list-only read answer the status line in request order', async () => {
  const h = setup();
  await h.repository.refresh();
  const lists: ((reply: Partial<RawResponse>) => void)[] = [];
  h.route('/api/plants', () => new Promise((resolve) => { lists.push(resolve); }));
  const ok = { body: JSON.stringify([plantRow('p1', 'Synthetic fern')]) };
  const cases = [
    { older: 'full', newer: 'alone', olderReply: ok, newerReply: { status: 503 }, shown: true },
    { older: 'full', newer: 'alone', olderReply: { status: 503 }, newerReply: ok, shown: false },
    { older: 'alone', newer: 'full', olderReply: ok, newerReply: { status: 503 }, shown: true },
    { older: 'alone', newer: 'full', olderReply: { status: 503 }, newerReply: ok, shown: false },
  ] as const;
  for (const { older, newer, olderReply, newerReply, shown } of cases) {
    lists.length = 0;
    const start = (kind: 'full' | 'alone') => (kind === 'full' ? h.repository.refresh() : h.repository.refreshPlants());
    const first = start(older);
    await new Promise((resolve) => setImmediate(resolve));
    const second = start(newer);
    await new Promise((resolve) => setImmediate(resolve));
    lists[1](newerReply);
    await second;
    lists[0](olderReply);
    await first;
    expect({ older, newer, shown: h.repository.get().serverUnavailable }).toEqual({ older, newer, shown });
  }
});

test('a plant row whose site is not text keeps the last good list, and search still works on it', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/plants', () => ({ body: JSON.stringify([{ ...plantRow('p1', 'Synthetic fern'), site_name: 42 }]) }));
  await h.repository.refreshPlants();
  expect(h.repository.get()).toMatchObject({ plants: PLANTS, serverUnavailable: true });
  const [kept] = parsePlants(h.repository.get().plants);
  expect(matchesSearch(kept, 'nothing like it')).toBe(false);
  const [older] = parsePlants(JSON.stringify([{ ...plantRow('p1', 'Synthetic fern'), site_name: 42 }]));
  expect(matchesSearch(older, '42')).toBe(true);
});

test('a plant or cover id the plant page and photo cache cannot read keeps the last good list; older rows drop them', async () => {
  const h = setup();
  await h.repository.refresh();
  for (const bad of [{ ...plantRow('p1', 'Synthetic fern'), id: 'plant 1' }, { ...plantRow('p1', 'Synthetic fern'), cover_photo_id: 'photo 1' }]) {
    h.route('/api/plants', () => ({ body: JSON.stringify([bad]) }));
    await h.repository.refreshPlants();
    expect(h.repository.get()).toMatchObject({ plants: PLANTS, serverUnavailable: true });
  }
  const older = parsePlants(JSON.stringify([{ ...plantRow('p1', 'A'), id: 'plant 1' }, { ...plantRow('p2', 'B'), cover_photo_id: 'photo 1' }]));
  expect(older.map((plant) => [plant.id, plant.coverPhotoId])).toEqual([['p2', null]]);
});

test('an identity whose member id is not one safe path segment changes nothing', async () => {
  const h = setup();
  await h.repository.refresh();
  for (const id of ['', 'a/b', '../m2']) {
    h.route('/api/me', () => ({ body: identity(id, 'owner') }));
    await h.repository.refresh();
    expect(h.repository.get()).toMatchObject({ member: { id: 'm1', role: 'owner' }, plants: PLANTS, serverUnavailable: true });
  }
  expect(h.changes).toEqual([{ id: 'm1', role: 'owner' }]);
});

test('older cached rows without a text id are left out and the valid plants stay', () => {
  const rows = parsePlants(JSON.stringify([null, { display_name: 'No id' }, { ...plantRow('p1', 'A'), id: 7 }, plantRow('p2', 'Kept')]));
  expect(rows.map((plant) => plant.id)).toEqual(['p2']);
});

test('at start the photo cache drops files it never indexed and rows whose file is gone, so the cap counts the disk', async () => {
  const db = nodeDb();
  const { disk, files } = memoryDisk();
  const s = server();
  s.route('/api/photos/a/thumb', () => ({ body: base64Of(8) }));
  s.route('/api/photos/b/thumb', () => ({ body: base64Of(8) }));
  const first = new PhotoCache(db, disk, s.api as never, () => true, () => owner, 16);
  await first.load(owner, 'a');
  await first.load(owner, 'b');
  // The process ended after writing c's file and before indexing it, and after removing b's file but not its row.
  files.set('m1.owner/c.thumb.jpg', base64Of(8));
  files.delete('m1.owner/b.thumb.jpg');
  const restarted = new PhotoCache(db, disk, s.api as never, () => true, () => owner, 16);
  expect([...files.keys()]).toEqual(['m1.owner/a.thumb.jpg']);
  expect(db.all<{ key: string }>('SELECT key FROM photo_cache').map((row) => row.key)).toEqual(['m1.owner/a/thumb']);
  const bytes = [...files.values()].reduce((sum, body) => sum + Buffer.from(body, 'base64').length, 0);
  expect(bytes).toBe(restarted.totalBytes());
});

test('the start-up photo check trims to the cap, least recently used first', async () => {
  const db = nodeDb();
  const { disk, files } = memoryDisk();
  const s = server();
  s.route('/api/photos/a/thumb', () => ({ body: base64Of(8) }));
  s.route('/api/photos/b/thumb', () => ({ body: base64Of(8) }));
  const first = new PhotoCache(db, disk, s.api as never, () => true, () => owner, 16);
  await first.load(owner, 'a');
  await first.load(owner, 'b');
  const restarted = new PhotoCache(db, disk, s.api as never, () => true, () => owner, 8);
  expect([...files.keys()]).toEqual(['m1.owner/b.thumb.jpg']);
  expect(restarted.totalBytes()).toBe(8);
});

test('at start a replacement the process left half written (its .part file) goes, and the indexed photo stays', async () => {
  const db = nodeDb();
  const { disk, files } = memoryDisk();
  const s = server();
  s.route('/api/photos/a/thumb', () => ({ body: base64Of(8) }));
  const first = new PhotoCache(db, disk, s.api as never, () => true, () => owner, 16);
  await first.load(owner, 'a');
  files.set('m1.owner/a.thumb.jpg.part', '');
  new PhotoCache(db, disk, s.api as never, () => false, () => owner, 16);
  expect([...files.keys()]).toEqual(['m1.owner/a.thumb.jpg']);
  expect(await first.load(owner, 'a')).toBe('file:///cache/photos/m1.owner/a.thumb.jpg');
});

test('two loads of the same photo at once share one download and both get the file', async () => {
  const db = nodeDb();
  const { disk } = memoryDisk();
  const s = server();
  let release!: () => void;
  s.route('/api/photos/a/display', () => new Promise((resolve) => { release = () => resolve({ body: base64Of(8) }); }));
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
  const first = photos.load(owner, 'a', 'display');
  const second = photos.load(owner, 'a', 'display');
  await new Promise((resolve) => setImmediate(resolve));
  release();
  expect(await Promise.all([first, second])).toEqual(['file:///cache/photos/m1.owner/a.display.jpg', 'file:///cache/photos/m1.owner/a.display.jpg']);
  expect(s.seen.filter((path) => path === '/api/photos/a/display')).toHaveLength(1);
});

test('a photo write from before a wipe never replaces or removes the new session copy', async () => {
  const db = nodeDb();
  const { disk, files, holdNextWrite } = memoryDisk();
  const s = server();
  s.route('/api/photos/a/display', () => ({ body: base64Of(8) }));
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
  const release = holdNextWrite();
  const old = photos.load(owner, 'a', 'display');
  await new Promise((resolve) => setImmediate(resolve));
  photos.wipe();
  expect(await photos.load(owner, 'a', 'display')).toBe('file:///cache/photos/m1.owner/a.display.jpg');
  release();
  expect(await old).toBeNull();
  expect([...files.keys()]).toEqual(['m1.owner/a.display.jpg']);
  expect(await photos.load(owner, 'a', 'display')).toBe('file:///cache/photos/m1.owner/a.display.jpg');
});

test('/api/meta is saved with the time it answered, not when slower task reads end', async () => {
  const h = setup();
  await h.repository.refresh();
  let clock = 100;
  const timed = createRepository({ api: h.api as never, cache: h.cache, online: () => true, onMemberChanged: () => undefined, now: () => clock });
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/tasks?view=today', () => new Promise((resolve) => { release = resolve; }));
  const refresh = timed.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  clock = 300;
  release({ status: 503 });
  await refresh;
  expect(timed.get()).toMatchObject({ metaReadAt: 100, serverUnavailable: true });
});

test('a wipe between a photo taking its name and being indexed leaves no row behind', async () => {
  const db = nodeDb();
  const { disk, files, onNextWritten } = memoryDisk();
  const s = server();
  s.route('/api/photos/a/display', () => ({ body: base64Of(3) }));
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
  onNextWritten(() => photos.wipe());
  expect(await photos.load(owner, 'a', 'display')).toBeNull();
  expect(files.size).toBe(0);
  expect(db.all('SELECT * FROM photo_cache')).toEqual([]);
  expect(photos.totalBytes()).toBe(0);
});


test('a caller that joined a photo load which then failed asks once more on its own', async () => {
  const db = nodeDb();
  const { disk } = memoryDisk();
  const s = server();
  let answers = 0;
  let release!: () => void;
  s.route('/api/photos/a/display', () => {
    answers += 1;
    if (answers === 1) return new Promise((resolve) => { release = () => resolve({ status: 503 }); });
    return { body: base64Of(8) };
  });
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
  const before = photos.load(owner, 'a', 'display');
  const joined = photos.load(owner, 'a', 'display');
  await new Promise((resolve) => setImmediate(resolve));
  release();
  expect(await before).toBeNull();
  expect(await joined).toBe('file:///cache/photos/m1.owner/a.display.jpg');
  expect(s.seen.filter((path) => path === '/api/photos/a/display')).toHaveLength(2);
});

test('callers that join a failing photo load share one retry: five callers make at most two requests', async () => {
  const db = nodeDb();
  const { disk } = memoryDisk();
  const s = server();
  let release!: () => void;
  let first = true;
  s.route('/api/photos/a/display', () => {
    if (!first) return { status: 503 };
    first = false;
    return new Promise((resolve) => { release = () => resolve({ status: 503 }); });
  });
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
  const loads = Array.from({ length: 5 }, () => photos.load(owner, 'a', 'display'));
  await new Promise((resolve) => setImmediate(resolve));
  release();
  expect(await Promise.all(loads)).toEqual([null, null, null, null, null]);
  expect(s.seen.filter((path) => path === '/api/photos/a/display')).toHaveLength(2);
});

test('a caller that joined a photo load before a wipe does not retry into the new session', async () => {
  const db = nodeDb();
  const { disk, files } = memoryDisk();
  const s = server();
  let release!: () => void;
  s.route('/api/photos/a/display', () => new Promise((resolve) => { release = () => resolve({ status: 503 }); }));
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
  const started = photos.load(owner, 'a', 'display');
  const joined = photos.load(owner, 'a', 'display');
  await new Promise((resolve) => setImmediate(resolve));
  photos.wipe();
  release();
  expect(await started).toBeNull();
  expect(await joined).toBeNull();
  expect(s.seen.filter((path) => path === '/api/photos/a/display')).toHaveLength(1);
  expect(files.size).toBe(0);
});

test('a joining refresh waits for the one running and asks for no second pass', async () => {
  const h = setup();
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/me', () => new Promise((resolve) => { release = resolve; }));
  const running = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  const joined = h.repository.refresh('join');
  release({ body: identity('m1', 'owner') });
  await Promise.all([running, joined]);
  expect(h.seen.filter((key) => key === '/api/me')).toHaveLength(1);
});

test('a role change that arrives after the phone went offline keeps Offline', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/me', () => new Promise((resolve) => { release = resolve; }));
  const held = new Promise<void>(() => undefined);
  h.route('/api/tasks?view=today', () => held as never);
  const refresh = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  h.setOnline(false);
  h.repository.connectivityChanged(false);
  release({ body: identity('m1', 'sitter') });
  await new Promise((resolve) => setImmediate(resolve));
  expect(h.repository.get()).toMatchObject({ member: { role: 'sitter' }, offline: true });
  void refresh;
});

test('a wipe after a photo is placed but before its callers hear back gives them nothing, at any step', async () => {
  // A wipe queued this many microtasks after the file took its name, through the load's own clean-up.
  for (const steps of [2, 3, 4]) {
    const db = nodeDb();
    const { disk, files, onNextWritten } = memoryDisk();
    const s = server();
    s.route('/api/photos/a/display', () => ({ body: base64Of(3) }));
    const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
    const first = photos.load(owner, 'a', 'display');
    const joined = photos.load(owner, 'a', 'display');
    const later = (count: number, run: () => void): void => (count === 0 ? run() : queueMicrotask(() => later(count - 1, run)));
    onNextWritten(() => later(steps, () => photos.wipe()));
    expect({ steps, first: await first, joined: await joined, files: files.size }).toEqual({ steps, first: null, joined: null, files: 0 });
  }
});

test('a wipe right after a cached photo is found gives its callers nothing', async () => {
  const db = nodeDb();
  const { disk } = memoryDisk();
  const s = server();
  s.route('/api/photos/a/display', () => ({ body: base64Of(3) }));
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
  await photos.load(owner, 'a', 'display');
  const first = photos.load(owner, 'a', 'display');
  const joined = photos.load(owner, 'a', 'display');
  queueMicrotask(() => photos.wipe());
  expect(await first).toBeNull();
  expect(await joined).toBeNull();
});

test('a role change cleans up the old member before the new one is bound', async () => {
  const h = setup();
  await h.repository.refresh();
  const boundWhenCleaned: (Member | null)[] = [];
  const repository = createRepository({ api: h.api as never, cache: h.cache, online: () => true, onMemberChanged: () => boundWhenCleaned.push(h.cache.member()) });
  repository.restore();
  h.route('/api/me', () => ({ body: identity('m1', 'sitter') }));
  await repository.refresh();
  expect(boundWhenCleaned).toEqual([{ id: 'm1', role: 'owner' }]);
  expect(h.cache.member()).toEqual({ id: 'm1', role: 'sitter' });
});

test('a joined caller whose shared retry succeeds gets nothing if a wipe lands before it hears back, at any step', async () => {
  // Every step up to the joined caller's own result settling (8); from step 9 the result is out, and what the
  // caller does with it is past what the cache can see.
  for (let steps = 2; steps <= 8; steps += 1) {
    const db = nodeDb();
    const { disk, files, onNextWritten } = memoryDisk();
    const s = server();
    let release!: () => void;
    let first = true;
    s.route('/api/photos/a/display', () => {
      if (!first) return { body: base64Of(3) };
      first = false;
      return new Promise((resolve) => { release = () => resolve({ status: 503 }); });
    });
    const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner);
    const started = photos.load(owner, 'a', 'display');
    const joined = photos.load(owner, 'a', 'display');
    await new Promise((resolve) => setImmediate(resolve));
    const later = (count: number, run: () => void): void => (count === 0 ? run() : queueMicrotask(() => later(count - 1, run)));
    onNextWritten(() => later(steps, () => photos.wipe()));
    release();
    expect({ steps, started: await started, joined: await joined, files: files.size }).toEqual({ steps, started: null, joined: null, files: 0 });
  }
});

test('a repeat online report reads again only if the refresh running or last done failed', async () => {
  for (const [reply, reads] of [[{ body: identity('m1', 'owner') }, 1], [{ status: 503 }, 2]] as const) {
    const h = setup();
    let release!: (value: Partial<RawResponse>) => void;
    let first = true;
    h.route('/api/me', () => {
      if (!first) return { body: identity('m1', 'owner') };
      first = false;
      return new Promise((resolve) => { release = resolve; });
    });
    const running = h.repository.refresh();
    await new Promise((resolve) => setImmediate(resolve));
    const repeat = h.repository.refresh('ifFailed');
    release(reply);
    await Promise.all([running, repeat]);
    expect({ reply, reads: h.seen.filter((key) => key === '/api/me').length }).toEqual({ reply, reads });
  }
});

test('with no refresh running, a repeat online report reads only after a failed read', async () => {
  const h = setup();
  await h.repository.refresh();
  await h.repository.refresh('ifFailed');
  expect(h.seen.filter((key) => key === '/api/me')).toHaveLength(1);
  h.route('/api/me', () => ({ status: 503 }));
  await h.repository.refresh();
  h.route('/api/me', () => ({ body: identity('m1', 'owner') }));
  await h.repository.refresh('ifFailed');
  expect(h.seen.filter((key) => key === '/api/me')).toHaveLength(3);
  expect(h.repository.get().serverUnavailable).toBe(false);
});

test('a repeat online report reads again after a plant-list read alone said Fytorium is not responding', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/plants', () => ({ status: 503 }));
  await h.repository.refreshPlants();
  expect(h.repository.get().serverUnavailable).toBe(true);
  h.route('/api/plants', () => ({ body: PLANTS }));
  await h.repository.refresh('ifFailed');
  expect(h.seen.filter((key) => key === '/api/me')).toHaveLength(2);
  expect(h.repository.get().serverUnavailable).toBe(false);
});

test('a repeat online report during a full refresh that works reads again after a newer plant-list read failed', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: () => void;
  h.route('/api/tasks?view=upcoming', () => new Promise((resolve) => { release = () => resolve({ body: UPCOMING }); }));
  const running = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  h.route('/api/plants', () => ({ status: 503 }));
  await h.repository.refreshPlants();
  expect(h.repository.get().serverUnavailable).toBe(true);
  const repeat = h.repository.refresh('ifFailed');
  h.route('/api/plants', () => ({ body: PLANTS }));
  h.route('/api/tasks?view=upcoming', () => ({ body: UPCOMING }));
  release();
  await Promise.all([running, repeat]);
  expect(h.seen.filter((key) => key === '/api/me')).toHaveLength(3);
  expect(h.repository.get().serverUnavailable).toBe(false);
});

test('a plant-list read that works does not cancel the retry a failed full refresh needs', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/me', () => ({ status: 503 }));
  await h.repository.refresh();
  await h.repository.refreshPlants();
  expect(h.repository.get().serverUnavailable).toBe(false);
  h.route('/api/me', () => ({ body: identity('m1', 'owner') }));
  await h.repository.refresh('ifFailed');
  expect(h.seen.filter((key) => key === '/api/me')).toHaveLength(3);
});

test('a data read that gets 426 keeps the update stop until a full refresh succeeds', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/tasks?view=today', () => ({ status: 426, body: '{"error":"update_required","minAppVersion":"3.0.0"}' }));
  await h.repository.refresh();
  expect(h.repository.get()).toMatchObject({ updateRequired: true, message: null });
  h.route('/api/tasks?view=today', () => ({ status: 503 }));
  await h.repository.refresh();
  await h.repository.refreshPlants();
  expect(h.repository.get().updateRequired).toBe(true);
  h.route('/api/tasks?view=today', () => ({ body: TODAY }));
  await h.repository.refresh();
  expect(h.repository.get().updateRequired).toBe(false);
});

test('a full refresh whose plant list fails counts as failed, so a repeat online report retries it', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/plants', () => ({ status: 503 }));
  await h.repository.refresh();
  h.route('/api/plants', () => ({ body: PLANTS }));
  await h.repository.refreshPlants();
  await h.repository.refresh('ifFailed');
  expect(h.seen.filter((key) => key === '/api/me')).toHaveLength(3);
});

test('the data side of the update stop survives a role change and any 426 in the batch or on a plant page raises it', async () => {
  const h = setup();
  await h.repository.refresh();
  h.route('/api/tasks?view=today', () => ({ status: 503 }));
  h.route('/api/tasks?view=upcoming', () => ({ status: 426, body: '{"error":"update_required"}' }));
  await h.repository.refresh();
  expect(h.repository.get().updateRequired).toBe(true);
  h.route('/api/me', () => ({ body: identity('m1', 'sitter') }));
  h.route('/api/tasks?view=upcoming', () => ({ body: UPCOMING }));
  await h.repository.refresh();
  expect(h.repository.get()).toMatchObject({ member: { role: 'sitter' }, updateRequired: true });
  h.route('/api/tasks?view=today', () => ({ body: TODAY }));
  await h.repository.refresh();
  expect(h.repository.get().updateRequired).toBe(false);
  h.route('/api/plants/p1', () => ({ status: 426, body: '{"error":"update_required"}' }));
  await h.repository.plant('p1');
  expect(h.repository.get().updateRequired).toBe(true);
});

test('a full refresh that began before a newer 426 does not lift the stop', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/tasks?view=upcoming', () => new Promise((resolve) => { release = resolve; }));
  const full = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  h.route('/api/plants', () => ({ status: 426, body: '{"error":"update_required"}' }));
  await h.repository.refreshPlants();
  expect(h.repository.get().updateRequired).toBe(true);
  release({ body: UPCOMING });
  await full;
  expect(h.repository.get().updateRequired).toBe(true);
});

test('an older plant-list 426 raises the data stop although a newer read answered first', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  let first = true;
  h.route('/api/plants', () => {
    if (!first) return { body: PLANTS };
    first = false;
    return new Promise((resolve) => { release = resolve; });
  });
  const older = h.repository.refreshPlants();
  await new Promise((resolve) => setImmediate(resolve));
  await h.repository.refreshPlants();
  release({ status: 426, body: '{"error":"update_required"}' });
  await older;
  expect(h.repository.get().updateRequired).toBe(true);
});

test('a 426 in a full refresh raises the data stop as it answers, before slower reads of the batch end', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  h.route('/api/tasks?view=today', () => new Promise((resolve) => { release = resolve; }));
  h.route('/api/tasks?view=upcoming', () => ({ status: 426, body: '{"error":"update_required"}' }));
  const refresh = h.repository.refresh();
  for (let tick = 0; tick < 5; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  expect(h.repository.get().updateRequired).toBe(true);
  release({ body: TODAY });
  await refresh;
  expect(h.repository.get().updateRequired).toBe(true);
});

test('Check again holds the data stop until its care refresh succeeds', async () => {
  const h = setup();
  await h.repository.refresh();
  h.repository.requireUpdate();
  h.route('/api/me', () => ({ status: 503 }));
  await h.repository.refresh();
  expect(h.repository.get().updateRequired).toBe(true);
  h.route('/api/me', () => ({ body: identity('m1', 'owner') }));
  await h.repository.refresh();
  expect(h.repository.get().updateRequired).toBe(false);
});

test('a full refresh plant-list 426 raises the stop although a newer plant-list read answered first', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  let first = true;
  h.route('/api/plants', () => {
    if (!first) return { body: PLANTS };
    first = false;
    return new Promise((resolve) => { release = resolve; });
  });
  const full = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  await h.repository.refreshPlants();
  release({ status: 426, body: '{"error":"update_required"}' });
  await full;
  expect(h.repository.get().updateRequired).toBe(true);
});

test('a photo read that gets 426 holds the data stop, unless its load no longer counts', async () => {
  const db = nodeDb();
  const { disk } = memoryDisk();
  const s = server();
  s.route('/api/photos/a/display', () => ({ status: 426 }));
  const stops = jest.fn();
  const photos = new PhotoCache(db, disk, s.api as never, () => true, () => owner, undefined, stops);
  expect(await photos.load(owner, 'a', 'display')).toBeNull();
  expect(stops).toHaveBeenCalledTimes(1);
  let release!: (reply: Partial<RawResponse>) => void;
  s.route('/api/photos/b/display', () => new Promise((resolve) => { release = resolve; }));
  const late = photos.load(owner, 'b', 'display');
  await new Promise((resolve) => setImmediate(resolve));
  photos.wipe();
  release({ status: 426 });
  await late;
  expect(stops).toHaveBeenCalledTimes(1);
});

test('Check again on a refresh already running keeps the stop through that pass and lifts it after the next', async () => {
  const h = setup();
  await h.repository.refresh();
  let release!: (reply: Partial<RawResponse>) => void;
  let held = true;
  h.route('/api/me', () => {
    if (!held) return { body: identity('m1', 'owner') };
    held = false;
    return new Promise((resolve) => { release = resolve; });
  });
  const running = h.repository.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  h.repository.checkAgain();
  expect(h.repository.get().updateRequired).toBe(true);
  const changes: boolean[] = [];
  const stop = h.repository.subscribe(() => changes.push(h.repository.get().updateRequired));
  release({ body: identity('m1', 'owner') });
  await running;
  stop();
  expect(h.seen.filter((key) => key === '/api/me').length).toBe(3);
  expect(h.repository.get().updateRequired).toBe(false);
  expect(changes.indexOf(false)).toBeGreaterThan(0);
});

// The production wiring of services.ts, with the repository reading the connectivity store's online value.
function woken(start: 'online' | 'offline') {
  const h = setup();
  let repository!: ReturnType<typeof createRepository>;
  let probe: () => Promise<unknown> = async () => undefined;
  const connection = createConnectivity({
    request: () => probe(), onBack: () => { void repository.refresh(); },
    onNetworkChanged: () => { void repository.refresh(); }, onStillOnline: () => { void repository.refresh('ifFailed'); }, onLost: () => undefined,
  });
  repository = createRepository({ api: h.api as never, cache: new CareCache(nodeDb()), online: () => connection.online(), onMemberChanged: () => undefined, now: () => 1_000 });
  connection.systemNetwork('100:1');
  if (start === 'offline') connection.report(false);
  const meReads = () => h.seen.filter((key) => key === '/api/me').length;
  return { ...h, repository, connection, meReads, setProbe: (next: () => Promise<unknown>) => { probe = next; } };
}

test('an Android wake reads once through the system network: healthy, after a failed read, after a reconnect, behind a running read', async () => {
  const reads = async (before: 'healthy' | 'failed' | 'offline' | 'unreachable' | 'running') => {
    const w = woken(before === 'offline' || before === 'unreachable' ? 'offline' : 'online');
    if (before === 'failed') { w.route('/api/me', () => ({ status: 503 })); await w.repository.refresh(); w.route('/api/me', () => ({ body: identity('m1', 'owner') })); }
    if (before === 'healthy') await w.repository.refresh();
    let release = () => undefined as void;
    let earlier: Promise<void> = Promise.resolve();
    if (before === 'running') {
      w.route('/api/me', () => new Promise((resolve) => { release = () => resolve({ body: identity('m1', 'owner') }); }));
      earlier = w.repository.refresh();
      await new Promise((resolve) => setImmediate(resolve));
      w.route('/api/me', () => ({ body: identity('m1', 'owner') }));
    }
    const seen = w.meReads();
    const wake = backgroundWake({ care: w.repository, signedIn: () => true, readNetwork: () => w.connection.systemNetwork(before === 'unreachable' ? null : '101:0') });
    release();
    await Promise.all([earlier, wake]);
    return w.meReads() - seen;
  };
  expect({ healthy: await reads('healthy'), failed: await reads('failed'), offline: await reads('offline'), unreachable: await reads('unreachable'), running: await reads('running') })
    .toEqual({ healthy: 1, failed: 1, offline: 1, unreachable: 0, running: 1 });
});

test('an iOS wake whose probe answers after the read it found running has ended reads once, through the reconnect', async () => {
  const w = woken('offline');
  let releaseRead!: () => void;
  w.route('/api/me', () => new Promise((resolve) => { releaseRead = () => resolve({ body: identity('m1', 'owner') }); }));
  w.connection.report(true);
  await new Promise((resolve) => setImmediate(resolve));
  w.connection.report(false);
  let answer!: () => void;
  w.setProbe(() => new Promise<void>((resolve) => { answer = resolve; }));
  const seen = w.meReads();
  const wake = backgroundWake({ care: w.repository, signedIn: () => true, readNetwork: () => w.connection.probe() });
  w.route('/api/me', () => ({ body: identity('m1', 'owner') }));
  releaseRead();
  while (w.repository.refreshing()) await new Promise((resolve) => setImmediate(resolve));
  answer();
  await wake;
  expect(w.meReads() - seen).toBe(1);
});
