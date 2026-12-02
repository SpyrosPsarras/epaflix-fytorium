import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRoute } from '@react-navigation/native';
import type { Repository, CareState } from '../data/repository';
import type { PhotoCache } from '../data/photos';
import type { Drafts } from '../data/drafts';
import { SAFE_ID, memberKey } from '../data/cache';
import { pageKey, type TabName } from './routes';

export type AppDeps = {
  care: Repository;
  photos: PhotoCache;
  drafts: Drafts;
  appVersion: string;
  serverVersion: string | null;
  serverVersionAt: number | null;
  online: boolean;
  busy: boolean;
  logout(): void;
  copyDiagnostics(): void;
  // W6-P9: keeps the task when Back at Today's root would otherwise drop a waiting draft.
  moveTaskToBack(): void;
  // W6-P11: tells Android whether Back goes to the app.
  setBackHandled(value: boolean): void;
};

// The tab whose stack a page is in, so a question can lead back to it (W6-P26).
export const TabContext = createContext<TabName>('Today');
export const useTab = () => useContext(TabContext);
// Whether that tab is the one shown: questions render above every tab, so a page's question shows only in its tab.
// A page covered in its own stack still asks, since what it blocks (a reselect, a notification tap) acts there.
export const TabShownContext = createContext(true);
// True while the update stop covers the shell: its dialogs wait hidden, keeping their state, and Back is the stop's.
export const CoveredContext = createContext(false);
export const useCovered = () => useContext(CoveredContext);
// Android sends Back to the app when the shell wants it; under the stop, only while its Log out question is on
// screen (Kotlin turns the shell's handlers off under the stop). A restored question still waiting for its stop is
// not on screen.
export const appTakesBack = (input: { shell: boolean; stopShown: boolean; questionOpen: boolean }) =>
  (input.stopShown ? input.questionOpen : input.shell);

// What App tells Android: the shell's wish and the stop's state, sent together on each change.
export function createBackFlag(send: (value: boolean) => void) {
  const state = { shell: false, stopShown: false, questionOpen: false };
  return {
    shell(value: boolean) { state.shell = value; send(appTakesBack(state)); },
    stop(shown: boolean, questionOpen: boolean) { state.stopShown = shown; state.questionOpen = questionOpen; send(appTakesBack(state)); },
  };
}
export const useTabShown = () => useContext(TabShownContext);

const DepsContext = createContext<AppDeps | null>(null);
export const DepsProvider = DepsContext.Provider;

export function useDeps(): AppDeps {
  const deps = useContext(DepsContext);
  if (!deps) throw new Error('No app dependencies');
  return deps;
}

export function useCare(): CareState {
  const { care } = useDeps();
  return useSyncExternalStore(care.subscribe, care.get);
}

export function useMemberKey(): string {
  const member = useCare().member;
  return member ? memberKey(member) : 'none';
}

// Page state (a query, a scroll position, a typed draft) that survives Android ending the process or recreating the
// activity. It is stored under the page's route, and the shell removes it when that route leaves its stack (W6-P4).
export function useDraft<T>(name: string, initial: T): [T, (value: T) => void] {
  const { drafts } = useDeps();
  const key = pageKey(useMemberKey(), useRoute().key, name);
  const [value, setValue] = useState<T>(() => drafts.get<T>(key) ?? initial);
  return [value, (next: T) => { setValue(next); drafts.put(key, next); }];
}

// An open question outside any page (the update stop's Log out), saved so it survives Android recreating the
// activity (W5a-P5). `id` names whose question it is (member and role, or signed out): another id starts closed.
// It closes, and forgets the saved answer, when its stop stops showing.
// A restored answer whose stop has not come back by the time the start's checks settle is discarded.
export function useSavedFlag(store: { read(): boolean; write(open: boolean): void } | null, id: string | null, shown: boolean, settled = true):
  [boolean, (value: boolean) => void] {
  const [state, setState] = useState<{ id: string | null; open: boolean }>({ id: null, open: false });
  // An effect on purpose: the N3 decision that wipes drafts on a cold start runs in the shell's first render,
  // after this component's own state is set up.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ id, open: id !== null && store !== null && store.read() });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const wasShown = useRef(shown);
  useEffect(() => {
    if (state.open && !shown && (wasShown.current || settled)) {
      store?.write(false);
      setState({ id, open: false });
    }
    wasShown.current = shown;
  });
  const open = state.id === id && state.open;
  return [open, (next: boolean) => {
    setState({ id, open: next });
    store?.write(next);
  }];
}

export type Plant = { id: string; name: string; scientificName: string | null; siteName: string | null; coverPhotoId: string | null };

// The few plant fields the W3 pages need; the plant waves read the rest.
// The Plants grid's search, which Find shares (W6-P13): name, scientific name or site (Kotlin PlantViews.kt:78-80).
export function matchesSearch(plant: Plant, query: string): boolean {
  const wanted = query.trim().toLowerCase();
  return [plant.name, plant.scientificName, plant.siteName].some((field) => field?.toLowerCase().includes(wanted));
}

// Offline with the time of the last good read, and its day when that was not today (Kotlin Repository.connectionLine).
export function statusText(care: { offline: boolean; serverUnavailable: boolean; lastUpdated: number | null }, now = new Date()): string {
  if (care.serverUnavailable && !care.offline) return "Fytorium isn't responding";
  if (!care.offline) return '';
  if (care.lastUpdated === null) return 'Offline';
  const at = new Date(care.lastUpdated);
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options).format(at);
  const day = at.toDateString() === now.toDateString() ? '' : `${part({ weekday: 'short' })} ${part({ day: 'numeric' })} ${part({ month: 'short' })} `;
  return `Offline · updated ${day}${at.toTimeString().slice(0, 5)}`;
}

// The server version from the last good /api/meta, for About when this process has not read it yet (Kotlin AppShell).
export function cachedServerVersion(meta: string | null): string | null {
  try {
    const version = meta ? JSON.parse(meta)?.serverVersion : null;
    return typeof version === 'string' && version.trim() ? version : null;
  } catch {
    return null;
  }
}

export function parsePlants(json: string | null): Plant[] {
  if (!json) return [];
  try {
    const rows = JSON.parse(json);
    // A row cached before ids were checked: a plant the page cannot read is left out, a cover it cannot read is dropped.
    return Array.isArray(rows)
      ? rows.filter((row) => typeof row?.id === 'string' && SAFE_ID.test(row.id)).map((row) => ({
        id: String(row.id), name: String(row.display_name ?? row.nickname ?? row.canonical_name ?? 'Plant'),
        // Text even from a copy cached before replies were checked, so search never meets a number.
        scientificName: row.scientific_name == null ? null : String(row.scientific_name),
        siteName: row.site_name == null ? null : String(row.site_name),
        coverPhotoId: typeof row.cover_photo_id === 'string' && SAFE_ID.test(row.cover_photo_id) ? row.cover_photo_id : null,
      }))
      : [];
  } catch {
    return [];
  }
}

