import type { Api } from '../api/client';
import { NetworkError } from '../api/client';
import { CareCache, SAFE_ID, parseMember, sameMember, type Member } from './cache';

export type CareState = {
  member: Member | null;
  // Raw server snapshots; the screens of later waves parse what they show.
  today: string | null;
  upcoming: string | null;
  plants: string | null;
  meta: string | null;
  // When the cached /api/meta was read, so About can tell it from the update check's newer or older read.
  metaReadAt: number | null;
  identity: string | null;
  lastUpdated: number | null;
  offline: boolean;
  serverUnavailable: boolean;
  // A data read got 426: the update stop stays until a full refresh succeeds (W5a-P12, Kotlin careState).
  updateRequired: boolean;
  busy: boolean;
  message: string | null;
};

const empty = (offline: boolean): CareState => ({
  member: null, today: null, upcoming: null, plants: null, meta: null, metaReadAt: null, identity: null, lastUpdated: null,
  offline, serverUnavailable: false, updateRequired: false, busy: false, message: null,
});

// A 200 whose body is not the shape the lists need; it must not replace the last good copy (Kotlin parses first too).
class BadReply extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string';
// Ids the plant page and the photo cache can read (`SAFE_ID`); a list must not hold one they would refuse.
const safeId = (value: unknown) => typeof value === 'string' && SAFE_ID.test(value);
const absent = (value: unknown) => value === null || value === undefined;
const optional = (check: (value: unknown) => boolean) => (value: unknown) => absent(value) || check(value);
const number = (value: unknown) => typeof value === 'number';
const objects = (check: (row: Record<string, unknown>) => boolean) => (value: unknown) => Array.isArray(value) && value.every((row) => isObject(row) && check(row));

function validZone(zone: unknown): boolean {
  if (!text(zone)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: zone as string }); return true; } catch { return false; }
}

// The fields Kotlin's parsers require before a reply is saved (CareModels.kt parseEvent, parseTask, parseTaskList,
// parsePlant, parseTimezone), as text where Kotlin would coerce a number to text; ids also have to be ones the
// plant page and photo cache can read. The pages parse the rest when they arrive.
const isEvent = (event: Record<string, unknown>) => text(event.id) && text(event.plant_id) && text(event.kind) && text(event.occurred_on)
  && typeof event.can_undo === 'boolean' && optional(number)(event.batch_plant_count) && optional(number)(event.batch_event_count);
const isTask = (task: Record<string, unknown>) => text(task.status) && optional(number)(task.intervalDays)
  && objects((basis) => text(basis.input) && text(basis.source) && text(basis.adjustment) && optional(number)(basis.factor))(task.basedOn)
  && optional((event) => isObject(event) && isEvent(event))(task.completed_event);
const SHAPES = {
  tasks: (body: unknown) => isObject(body) && text(body.today) && text(body.view)
    && isObject(body.settings) && text(body.settings.sort) && text(body.settings.filter) && typeof body.settings.show_completed === 'boolean'
    && isObject(body.groups) && Object.values(body.groups).every(objects(isTask))
    && objects((section) => text(section.key) && text(section.label) && objects(isTask)(section.tasks))(body.sections),
  plants: objects((plant) => safeId(plant.id) && text(plant.display_name) && text(plant.scientific_name) && text(plant.status)
    && optional(number)(plant.pot_size_cm) && optional(text)(plant.site_name) && optional(safeId)(plant.cover_photo_id)),
  meta: (body: unknown) => isObject(body) && validZone(body.timezone),
};
const isPlant = (id: string) => (body: unknown) => SHAPES.plants([body]) && (body as { id: unknown }).id === id;

function checked(json: string, shape: (body: unknown) => boolean): string {
  let body: unknown;
  try { body = JSON.parse(json); } catch { throw new BadReply('Fytorium sent a reply this app cannot read.'); }
  if (!shape(body)) throw new BadReply('Fytorium sent a reply this app cannot read.');
  return json;
}

const readable = (json: string, shape: (body: unknown) => boolean) => {
  try { checked(json, shape); return true; } catch { return false; }
};

class ApiFailure extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type Deps = {
  api: Pick<Api, 'request'>;
  cache: CareCache;
  // A validated network: the phone can reach the internet, which says nothing about Fytorium.
  online(): boolean;
  // Runs whenever the bound member or role changes, before anything is read for the new one.
  onMemberChanged(member: Member | null): void;
  now?: () => number;
};

export const LISTS = ['today', 'upcoming', 'plants', 'meta'] as const;

// One generation per binding: any read that started before a wipe or a member change is ignored when it returns.
export function createRepository(deps: Deps) {
  const now = deps.now ?? Date.now;
  let state = empty(!deps.online());
  let generation = 0;
  let running: Promise<void> | null = null;
  let passes = 0;
  let retryIfFailed = false;
  // Whether the last full refresh failed, apart from the status line, which a plant-list-only read can clear.
  let lastFullFailed = false;
  let stops = 0;
  // The newest read per plant; an older one that answers later is ignored.
  const plantReads = new Map<string, number>();
  let reads = 0;
  const returns = new Set<() => void>();
  // The plant list is read by the full refresh and alone; the newest request that answers is the one kept.
  let listReads = 0;
  let listSaved = 0;
  // The status line follows the newest list answer too, success or failure.
  let listStatus = 0;
  const readPlantList = async (ticket = ++listReads) => {
    const json = checked(await read('/api/plants'), SHAPES.plants);
    return { json, ticket };
  };
  const newestStatus = (ticket: number) => {
    if (ticket < listStatus) return false;
    listStatus = ticket;
    return true;
  };
  const plantsToSave = (list: { json: string; ticket: number }): Record<string, string> => {
    if (list.ticket < listSaved) return {};
    listSaved = list.ticket;
    return { plants: list.json };
  };
  let again = false;
  const listeners = new Set<() => void>();

  function set(patch: Partial<CareState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  async function read(path: string, query?: Record<string, string>): Promise<string> {
    // A read started for an earlier binding raises no update stop when it answers (Astra W3 R31).
    const at = generation;
    const response = await deps.api.request(path, { query, current: () => generation === at });
    if (response.status < 200 || response.status > 299) {
      let message = `Fytorium answered ${response.status}.`;
      try { message = JSON.parse(response.body)?.message ?? JSON.parse(response.body)?.error ?? message; } catch { /* keep the status */ }
      throw new ApiFailure(response.status, message);
    }
    return response.body;
  }

  function loadCached() {
    const member = deps.cache.member();
    if (!member) return;
    const rows = Object.fromEntries(LISTS.map((name) => [name, deps.cache.get(member, name)]));
    set({
      member, identity: deps.cache.identity(),
      today: rows.today?.json ?? null, upcoming: rows.upcoming?.json ?? null, plants: rows.plants?.json ?? null, meta: rows.meta?.json ?? null,
      lastUpdated: rows.today?.refreshedAt ?? null, metaReadAt: rows.meta?.refreshedAt ?? null,
    });
  }

  // Every data read's 426 for the current binding raises the data side of the update stop, whichever error the
  // status line then shows; `stops` lets a full refresh that began before it leave the stop up.
  function noteStop(error: unknown, epoch: number) {
    if (epoch !== generation || !(error instanceof ApiFailure) || error.status !== 426) return;
    stops += 1;
    set({ updateRequired: true });
  }

  function failed(error: unknown, epoch: number) {
    noteStop(error, epoch);
    if (epoch !== generation) return;
    // Offline when the phone has no validated network; otherwise a failed request or a 5xx means Fytorium isn't responding.
    const offline = !deps.online();
    const status = error instanceof ApiFailure ? error.status : null;
    const unavailable = !offline && (error instanceof NetworkError || error instanceof BadReply || (status !== null && status >= 500));
    set({
      offline: offline || unavailable ? offline : state.offline,
      serverUnavailable: offline || unavailable ? unavailable : state.serverUnavailable,
      message: status !== null && status < 500 && status !== 426 ? (error as Error).message : null,
    });
  }

  async function refreshOnce() {
    passes += 1;
    loadCached();
    let epoch = generation;
    const stopsAtStart = stops;
    set({ busy: true, message: null });
    try {
      if (!deps.online()) throw new NetworkError('Offline');
      const identity = await read('/api/me');
      let member: Member;
      try { member = parseMember(identity); } catch { throw new BadReply('Fytorium sent a reply this app cannot read.'); }
      if (epoch !== generation) return;
      // The old member's photos, drafts and pages go before the new member is bound, so a process ended in between
      // leaves the old binding, and the next refresh cleans up and binds again.
      if (!sameMember(deps.cache.member(), member)) deps.onMemberChanged(member);
      if (deps.cache.bind(identity)) {
        // A new binding ends every read started for the one before; only this refresh carries on under the new one.
        generation += 1;
        epoch = generation;
        // The new member starts empty, but a phone that went offline meanwhile still shows Offline, and an update
        // stop stays until a full refresh succeeds (Kotlin keeps updateRequired across the rebind).
        set({ ...empty(!deps.online()), member, identity, busy: true, updateRequired: state.updateRequired });
      }
      // The plant list's own outcome is ordered with the list-only reads; the task lists and meta fail as before.
      const ticket = ++listReads;
      // Each read's 426 raises the data stop as it answers, not when the slowest read of the batch ends.
      const settle = (reply: Promise<string>) => reply.then((json) => ({ json }), (error: unknown) => { noteStop(error, epoch); return { error }; });
      // A good /api/meta is saved when it answers, with that time, even if the task lists then fail, so About
      // shows the version last read (W5a-P10) and can tell it from the update check's.
      const metaSaved = read('/api/meta').then((json) => {
        if (epoch === generation && readable(json, SHAPES.meta)) {
          deps.cache.save(member, { meta: json }, now());
          loadCached();
        }
        return json;
      });
      const [todayRead, upcomingRead, listed, metaRead] = await Promise.all([
        settle(read('/api/tasks', { view: 'today' })), settle(read('/api/tasks', { view: 'upcoming' })),
        readPlantList(ticket).then((list) => ({ list }), (error: unknown) => { noteStop(error, epoch); return { error }; }), settle(metaSaved),
      ]);
      if (epoch !== generation) return;
      for (const result of [todayRead, upcomingRead, metaRead]) if ('error' in result) throw result.error;
      const [today, upcoming, meta] = [todayRead, upcomingRead, metaRead].map((result) => (result as { json: string }).json);
      checked(today, SHAPES.tasks); checked(upcoming, SHAPES.tasks); checked(meta, SHAPES.meta);
      if ('error' in listed) {
        // Nothing of this refresh was saved, so it failed, whichever plant-list read owns the status line.
        lastFullFailed = true;
        if (newestStatus(ticket)) failed(listed.error, epoch);
        return;
      }
      deps.cache.save(member, { today, upcoming, ...plantsToSave(listed.list) }, now());
      const newest = newestStatus(ticket);
      loadCached();
      // The data is new, but a connection lost while it was on its way still shows as Offline; a newer list
      // answer that failed keeps its warning.
      set({
        offline: !deps.online(), updateRequired: stops === stopsAtStart ? false : state.updateRequired,
        ...(newest ? { serverUnavailable: false, message: null } : {}),
      });
      lastFullFailed = false;
    } catch (error) {
      lastFullFailed = true;
      failed(error, epoch);
    } finally {
      if (epoch === generation) set({ busy: false });
    }
  }

  return {
    get: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    restore: loadCached,
    refreshing: () => running !== null,
    // Counts full read passes started, so a wake can tell a pass that began after it from one that was running.
    passes: () => passes,
    // One refresh at a time; a request during a refresh runs once more after it, so the last answer is the newest.
    // 'queue' asks for one more pass after a refresh already running, so the last answer is the newest. 'join'
    // waits for the running one (an iOS background wake whose probe just started one has no time for two).
    // 'ifFailed' (a repeat online report) reads again only if the last read, or the one running, said Fytorium
    // isn't responding (a full refresh, or a list read on its own), as Kotlin's recheck queues a follow-up; a
    // healthy refresh stays one read.
    refresh(mode: 'queue' | 'join' | 'ifFailed' = 'queue'): Promise<void> {
      if (running) {
        if (mode === 'queue') again = true;
        if (mode === 'ifFailed') retryIfFailed = true;
        return running;
      }
      if (mode === 'ifFailed' && !lastFullFailed && !state.serverUnavailable) return Promise.resolve();
      running = (async () => {
        do {
          again = false;
          await refreshOnce();
          if (retryIfFailed && (lastFullFailed || state.serverUnavailable)) again = true;
          retryIfFailed = false;
        } while (again);
      })().finally(() => { running = null; });
      return running;
    },
    // The plant list alone, as Plants, Find and the picker read it on entry and return (Kotlin reads it apart from
    // the task lists, so a task outage does not hide new plants).
    async refreshPlants(): Promise<void> {
      const member = state.member;
      if (!member || !deps.online()) return;
      const epoch = generation;
      const ticket = ++listReads;
      try {
        const plants = await readPlantList(ticket);
        if (epoch !== generation) return;
        deps.cache.save(member, plantsToSave(plants), now());
        loadCached();
        if (newestStatus(ticket)) set({ offline: !deps.online(), serverUnavailable: false, message: null });
      } catch (error) {
        // A 426 raises the data stop whatever its order; the ticket decides only who owns the status line.
        noteStop(error, epoch);
        if (newestStatus(ticket)) failed(error, epoch);
      }
    },
    // The app came back to the foreground or online: an open page reads again (Kotlin ON_RESUME and reconnect).
    returned() { returns.forEach((listener) => listener()); },
    onReturn(listener: () => void) { returns.add(listener); return () => { returns.delete(listener); }; },
    connectivityChanged(online: boolean) {
      // A connected network does not prove Fytorium answers; only a refresh clears Offline.
      if (!online) set({ offline: true, serverUnavailable: false });
    },
    // A plant page's read, kept per member so it shows offline.
    async plant(id: string): Promise<{ json: string; refreshedAt: number } | null> {
      if (!SAFE_ID.test(id)) throw new Error('Invalid plant');
      const member = state.member;
      if (!member) return null;
      const epoch = generation;
      const resource = `plant/${id}`;
      const ticket = ++reads;
      plantReads.set(id, ticket);
      if (deps.online()) {
        try {
          const json = checked(await read(`/api/plants/${id}`), isPlant(id));
          if (epoch === generation && plantReads.get(id) === ticket) deps.cache.save(member, { [resource]: json }, now());
        } catch (error) {
          // A plant page's failed read stays with that page (Kotlin plantFailed); the shared status line belongs to
          // the list reads, so a page closed meanwhile cannot put a warning on Today or Find. A 426 still stops.
          noteStop(error, epoch);
        }
      }
      return epoch === generation && sameMember(state.member, member) ? deps.cache.get(member, resource) : null;
    },
    // Raises the data side of the update stop from outside a care read: a photo read's 426, and Check again, whose
    // data retry must succeed before the stop lifts (W5a-P12).
    requireUpdate() {
      stops += 1;
      set({ updateRequired: true });
    },
    // Check again's data side, in this order: the stop goes up before the retry starts, so only a refresh that
    // succeeds after the tap lifts it, and the shown page reads again.
    checkAgain() {
      this.requireUpdate();
      void this.refresh();
      this.returned();
    },
    wipe() {
      // A refresh asked for during the one in flight belongs to the session that just ended.
      again = false;
      retryIfFailed = false;
      lastFullFailed = false;
      generation += 1;
      deps.cache.wipe();
      deps.onMemberChanged(null);
      state = empty(!deps.online());
      listeners.forEach((listener) => listener());
    },
  };
}

export type Repository = ReturnType<typeof createRepository>;
