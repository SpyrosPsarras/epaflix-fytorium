import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import { getLocales } from 'expo-localization';
import Native from '../modules/fytorium-native';
import { createApi } from './api/client';
import { Credentials } from './session/credentials';
import { createConnectivity, metaProbe } from './connectivity';
import type { NetInfoState } from '@react-native-community/netinfo';
import { isOnline } from './online';
import { createSession } from './session/controller';
import { createPushRegistration } from './push/registration';
import { pushTokens } from './push/tokens';
import Storage from 'expo-sqlite/kv-store';
import * as diagnostics from './diagnostics';
import { endSession } from './session/end';
import { openAppDb } from './data/db';
import { CareCache } from './data/cache';
import { createRepository } from './data/repository';
import { PhotoCache, fileDisk } from './data/photos';
import { Drafts } from './data/drafts';

export const serverUrl: string = Constants.expoConfig?.extra?.serverUrl;
export const appVersion = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '0.0.0';
// First-run cleanup runs once per process; credentials, login and push registration wait for it to succeed.
const firstRunDone = Native.firstRun();

// Native module functions live on the module object, so they are wrapped rather than spread.
const flags = {
  getFlag: (name: Parameters<typeof Native.getFlag>[0]) => Native.getFlag(name),
  setFlag: (name: Parameters<typeof Native.setFlag>[0], value: boolean) => Native.setFlag(name, value),
  // A failed commit is retried once; SharedPreferences keeps the values in memory either way.
  setFlags: (values: Parameters<typeof Native.setFlags>[0]) => Native.setFlags(values) || Native.setFlags(values),
};

export const credentials = new Credentials(firstRunDone, {
  get: () => Native.getFlag('session_wipe_pending'),
  set: (value) => Native.setFlags({ session_wipe_pending: value }),
});

// The 6-hour read: WorkManager through the native worker on Android, BGTaskScheduler through expo-background-task on iOS.
export const BACKGROUND_TASK = 'fytorium-care-refresh';
export const background = {
  start() {
    if (Platform.OS === 'android') { Native.schedulePeriodicRefresh(); return; }
    const BackgroundTask = require('expo-background-task') as typeof import('expo-background-task');
    void BackgroundTask.registerTaskAsync(BACKGROUND_TASK, { minimumInterval: 360 }).catch(() => undefined);
  },
  stop() {
    if (Platform.OS === 'android') { Native.cancelRefresh(); return; }
    const BackgroundTask = require('expo-background-task') as typeof import('expo-background-task');
    void BackgroundTask.unregisterTaskAsync(BACKGROUND_TASK).catch(() => undefined);
  },
};

const late = { sessionEnded: async () => undefined as void, updateRequired: (_minimum: string | null) => undefined as void };

export const api = createApi({
  baseUrl: serverUrl, credentials, transport: Native.request, appVersion,
  platform: Platform.OS === 'ios' ? 'ios' : 'android',
  language: () => getLocales()[0]?.languageTag ?? 'en',
  deviceName: () => (Device.deviceName ?? Device.modelName ?? 'Fytorium phone').trim() || 'Fytorium phone',
  beforeWipe: () => push.closeGate(),
  onSessionLost: () => late.sessionEnded(),
  onUpdateRequired: (minimum) => late.updateRequired(minimum),
});

export const push = createPushRegistration({
  api, tokens: pushTokens, flags, ios: Platform.OS === 'ios',
  ready: () => firstRunDone,
  session: () => (credentials.tokens() ? credentials.session : null),
});

// One online value; NetInfo reports it (App), and an iOS foreground can probe Fytorium. A reconnect pushes the
// token, refreshes and lets a shown page read again.
export const connection = createConnectivity({
  request: metaProbe(Native.request, serverUrl, appVersion),
  onBack: () => {
    // A version stop that a check without a connection left up gets its check now the network is back.
    if (session.get().updateRequired) session.reconnected();
    void push.sync();
    if (credentials.tokens()) void care.refresh();
    care.returned();
  },
  onNetworkChanged: () => { if (credentials.tokens()) void care.refresh(); },
  onStillOnline: () => { if (credentials.tokens()) void care.refresh('ifFailed'); },
  onLost: () => care.connectivityChanged(false),
});// One NetInfo state into the store: on Android the default-network events, not NetInfo's type, tell a switch.
export const reportNetInfo = (state: NetInfoState) =>
  connection.report(isOnline(state, Platform.OS), Platform.OS === 'android' ? undefined : state.type);
// Android: the network as the system has it now, for a background wake. NetInfo's fetch can return the state it
// last delivered, an offline one in a process whose activity is gone. The wake reads once itself, so the network is
// only recorded; the report still runs a reconnect's steps, or a retry after a failed read.
export function readNetworkNow() {
  const key = Native.defaultNetwork();
  connection.recordNetwork(key);
  connection.report(key !== null);
}
if (Platform.OS === 'android') {
  connection.defaultNetwork(Native.defaultNetwork());
  Native.addListener('defaultNetwork', ({ network }) => connection.defaultNetwork(network));
}


// N9: on iOS the SQLite folder (cache, drafts, navigation, key-value store) is excluded from backup before anything opens.
if (Platform.OS === 'ios') {
  const { Paths } = require('expo-file-system') as typeof import('expo-file-system');
  Native.excludeFromBackup(decodeURI(new URL('SQLite', Paths.document.uri.endsWith('/') ? Paths.document.uri : Paths.document.uri + '/').pathname));
}
const db = openAppDb();
export const drafts = new Drafts(db);
export const photos = new PhotoCache(db, fileDisk(), api, connection.online, () => care.get().member, undefined, () => care.requireUpdate());
const NAV = 'nav.state';
// Navigation is brought back only when Android recreated the activity (N3) and for the same member and role.
// The update stop's open Log out question when no member is bound (signed out, or signed in before /api/me ever
// answered), kept outside the drafts a signed-out start wipes. It records whose question it is, so the two never
// mix; a start that is not an Android recreation clears it (W5a-P5, Kotlin rememberSaveable).
const STOP_QUESTION = 'update-stop-logout';
export const stopQuestionStore = (owner: 'signed-out' | 'signed-in') => ({
  read: () => Storage.getItemSync(STOP_QUESTION) === owner,
  write: (open: boolean) => { if (open) Storage.setItemSync(STOP_QUESTION, owner); else Storage.removeItemSync(STOP_QUESTION); },
});
export const clearStopQuestion = () => Storage.removeItemSync(STOP_QUESTION);

export const navigationStore = {
  read(): { member: string; state: unknown } | null {
    try { return JSON.parse(Storage.getItemSync(NAV) ?? 'null'); } catch { return null; }
  },
  write(member: string, state: unknown) { Storage.setItemSync(NAV, JSON.stringify({ member, state })); },
  clear() { Storage.removeItemSync(NAV); },
};
export const care = createRepository({
  api, cache: new CareCache(db), online: connection.online,
  // A new member or role starts without the last one's photos, drafts or pages.
  onMemberChanged: () => { photos.wipe(); drafts.wipe(); navigationStore.clear(); },
});

export const session = createSession({
  api, appVersion, loggedIn: () => credentials.tokens() !== null, ready: () => firstRunDone,
  onLoggedIn: () => {
    void push.sync();
    background.start();
    void care.refresh();
  },
  // Check again retries the data reads too (Kotlin MainActivity), and the shown page reads, as on a reconnect.
  // A full refresh that succeeds lifts the data side of the stop.
  onCheckAgain: () => { if (credentials.tokens()) care.checkAgain(); },
});

late.updateRequired = session.updateRequired;
late.sessionEnded = () => endSession({ push, background, care, diagnostics, session });
