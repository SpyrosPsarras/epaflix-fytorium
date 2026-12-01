import { useSyncExternalStore, type ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { CommonActions, DefaultTheme, type NavigationState } from '@react-navigation/native';
import { PaperProvider } from 'react-native-paper';
import type { RawResponse } from '../../../modules/fytorium-native';
import { CareCache, type Member } from '../../data/cache';
import { createRepository } from '../../data/repository';
import type { PhotoCache } from '../../data/photos';
import { Drafts } from '../../data/drafts';
import { CoveredContext, DepsProvider, type AppDeps } from '../../shell/context';
import { ShellProvider, useShell } from '../../shell/guards';
import { Shell, navigation } from '../../shell/Shell';
import { nodeDb } from './nodeDb';

export const owner: Member = { id: 'm1', role: 'owner' };
export const plantRow = (id: string, name: string, cover: string | null = null) => ({
  id, display_name: name, scientific_name: id === 'p2' ? 'Thymus synthetica' : 'Testoria lucida', status: 'active',
  site_name: id === 'p2' ? 'Synthetic kitchen' : 'Synthetic window', cover_photo_id: cover,
});

export async function setup(member: Member = owner) {
  const db = nodeDb();
  const cache = new CareCache(db);
  let identity = member;
  let plants = [plantRow('p1', 'Synthetic fern'), plantRow('p2', 'Synthetic thyme')];
  const failing = new Set<string>();
  const holds = new Map<string, Promise<void>>();
  let displayName: unknown = 'Synthetic member';
  let serverVersion = '1.9.0';
  const coverFails = new Set<string>();
  let coverLoads = 0;
  const coverHolds = new Map<string, Promise<void>>();
  const api = {
    request: async (path: string): Promise<RawResponse> => {
      const body: Record<string, string> = {
        '/api/me': JSON.stringify({ member: { ...identity, display_name: displayName } }),
        '/api/plants': JSON.stringify(plants),
        ...Object.fromEntries(plants.map((plant) => [`/api/plants/${plant.id}`, JSON.stringify(plant)])),
        '/api/tasks': JSON.stringify({ today: '2026-11-27', view: 'today', settings: { sort: 'task', filter: 'all', show_completed: false }, groups: {}, sections: [] }),
        '/api/meta': JSON.stringify({ timezone: 'Europe/Athens', serverVersion }),
      };
      await holds.get(path);
      if (failing.has(path)) return { status: 503, headers: {}, body: '' };
      return { status: body[path] !== undefined ? 200 : 404, headers: {}, body: body[path] ?? '{}' };
    },
  };
  const drafts = new Drafts(db);
  let moved = 0;
  let handlesBack: boolean | null = null;
  // The production wiring: a member or role change in the repository wipes drafts (services.ts).
  const care = createRepository({ api: api as never, cache, online: () => true, onMemberChanged: () => drafts.wipe() });
  await care.refresh();
  // Every cover loads as a file named after its id, so a test can see which cover shows.
  const photos = {
    load: async (_member: Member, id: string) => {
      coverLoads += 1;
      await coverHolds.get(id);
      return coverFails.has(id) ? null : `file:///photos/${id}.jpg`;
    },
  } as unknown as PhotoCache;
  const states: (NavigationState | undefined)[] = [];
  const homes = new Set<() => void>();
  let shell: ReturnType<typeof useShell> | null = null;
  function Capture() { shell = useShell(); return null; }
  const logout = jest.fn();
  const deps: AppDeps = { care, photos, drafts, appVersion: '2.0.0', serverVersion: '1.9.0', serverVersionAt: 0, online: true, busy: false, logout, copyDiagnostics: jest.fn(), moveTaskToBack: () => { moved += 1; },
    setBackHandled: (value: boolean) => { handlesBack = value; } };
  let subscriptions = 0;
  const subscribeOpenHome = (listener: () => void) => { subscriptions += 1; homes.add(listener); return () => { homes.delete(listener); }; };
  function Host({ initialState }: { initialState?: NavigationState }) {
    const state = useSyncExternalStore(care.subscribe, care.get);
    return (
      <Shell member={state.member} theme={DefaultTheme} initialState={initialState} onState={(next) => states.push(next)}
        subscribeOpenHome={subscribeOpenHome} />
    );
  }
  const tree = (initialState?: NavigationState, extra?: ReactNode, covered = false) => (
    <CoveredContext.Provider value={covered}><PaperProvider>
      <DepsProvider value={deps}>
        <ShellProvider>
          <Capture />
          {extra}
          <Host initialState={initialState} />
        </ShellProvider>
      </DepsProvider>
    </PaperProvider></CoveredContext.Provider>
  );
  const view = await render(tree());
  return {
    view, db, drafts, states, tree, logout, moved: () => moved, handlesBack: () => handlesBack, subscriptions: () => subscriptions,
    addPlant: (id: string, name: string) => { plants = [...plants, plantRow(id, name)]; },
    renamePlant: (id: string, name: string, cover: string | null = null) => { plants = plants.map((plant) => (plant.id === id ? plantRow(id, name, cover) : plant)); },
    fail: (path: string, on: boolean) => { if (on) failing.add(path); else failing.delete(path); },
    hold: (path: string) => {
      let release!: () => void;
      holds.set(path, new Promise<void>((resolve) => { release = resolve; }));
      return () => { holds.delete(path); release(); };
    },
    failCover: (id: string, on: boolean) => { if (on) coverFails.add(id); else coverFails.delete(id); },
    coverLoads: () => coverLoads,
    holdCover: (id: string) => {
      let release!: () => void;
      coverHolds.set(id, new Promise<void>((resolve) => { release = resolve; }));
      return () => { coverHolds.delete(id); release(); };
    },
    setDisplayName: (value: unknown) => { displayName = value; },
    setServerVersion: (value: string) => { serverVersion = value; },
    // The update check's own /api/meta read, as the session holds it.
    setSessionVersion: (value: string, at: number) => { deps.serverVersion = value; deps.serverVersionAt = at; },
    care,
    shell: () => shell!,
    openHome: () => act(() => homes.forEach((listener) => listener())),
    becomes: async (next: Member) => {
      identity = next;
      await act(async () => { await care.refresh(); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    },
  };
}

export const tab = (name: string) => screen.getByTestId(`tab-${name}`);
export const selected = (name: string) => tab(name).props.accessibilityState?.selected === true;
// Presses settle every navigation update and dialog animation before the next step.
export const press = async (element: Parameters<typeof fireEvent.press>[0]) => {
  await fireEvent.press(element);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
export const back = () => press(screen.getAllByLabelText('Back').at(-1)!);
export const systemBack = () => act(() => { navigation.dispatch(CommonActions.goBack()); });

