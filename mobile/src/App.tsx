import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Linking, Platform, ScrollView, StyleSheet, useColorScheme, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import NetInfo from '@react-native-community/netinfo';
import { DarkTheme as NavigationDark, DefaultTheme as NavigationLight, type Theme } from '@react-navigation/native';
import { MD3DarkTheme, MD3LightTheme, PaperProvider, Text } from 'react-native-paper';
import Native from '../modules/fytorium-native';
import { palette } from './theme';
import { REDIRECT_URI } from './session/pkce';
import { appVersion, care, clearStopQuestion, connection, drafts, stopQuestionStore, navigationStore, photos, push, session } from './services';
import { refreshInBackground } from './refresh';
import { isOnline } from './online';
import { openHomeSubscriber } from './push/openHome';
import { decideStopQuestion, startShell } from './shell/restore';
import { memberKey, type Member } from './data/cache';
import { DepsProvider, useSavedFlag } from './shell/context';
import { pageKey } from './shell/routes';
import { ShellProvider } from './shell/guards';
import { Shell } from './shell/Shell';
import { Stoppable } from './shell/Stoppable';
import { LoginPage } from './screens/LoginPage';
import { UpdateStop } from './screens/UpdateStop';

// Mounted once per logged-in screen: the N3 decision is made here, after the activity exists, never at bundle load.
function ShellHost({ member, theme }: { member: Member | null; theme: Theme }) {
  const [initialState] = useState(() => startShell({
    restored: Native.consumeRestoredFromSavedState(), member: member ? memberKey(member) : null, saved: navigationStore.read(),
    wipe: () => { navigationStore.clear(); drafts.wipe(); }, clearQuestion: clearStopQuestion,
  }));
  return (
    <Shell member={member} theme={theme} initialState={initialState}
      onState={(navigationState) => { if (member && navigationState) navigationStore.write(memberKey(member), navigationState); }}
      subscribeOpenHome={subscribeOpenHome} />
  );
}

// The spec's connectivity source is the platform's own reachability; NetInfo must not probe a URL of its own.
NetInfo.configure({ useNativeReachability: true, reachabilityShouldRun: () => false });

function useOnline(): boolean {
  useEffect(() => NetInfo.addEventListener((state) => connection.report(isOnline(state, Platform.OS), state.type)), []);
  return useSyncExternalStore(connection.subscribe, connection.online);
}

const clock = () => new Date().toTimeString().slice(0, 8);
// Back goes to the app when the shell wants it or the stop's Log out question is open (W6-P11).
const back = { shell: false, question: false };
const pushBack = () => Native.setBackHandled(back.shell || back.question);
const setBackHandled = (value: boolean) => { back.shell = value; pushBack(); };
// The stop held only by the data side says why: the version is fine, but the data has not loaded since.
const dataStopMessage = (care: { offline: boolean; serverUnavailable: boolean }) =>
  care.offline ? 'Checking needs a connection.' : care.serverUnavailable ? "Fytorium isn't responding. Try again." : null;
const subscribeOpenHome = openHomeSubscriber(Native as never, Platform.OS === 'android');

export default function App() {
  const scheme = useColorScheme();
  const colors = palette(scheme);
  const theme = { ...(scheme === 'dark' ? MD3DarkTheme : MD3LightTheme), colors: { ...(scheme === 'dark' ? MD3DarkTheme : MD3LightTheme).colors, ...colors } };
  const state = useSyncExternalStore(session.subscribe, session.get);
  const careState = useSyncExternalStore(care.subscribe, care.get);
  const online = useOnline();
  // A signed-out mount decides here; a signed-in one leaves the recreation flag, taken once, to the shell.
  useState(() => {
    if (!session.get().loggedIn) decideStopQuestion({ restored: Native.consumeRestoredFromSavedState(), clear: clearStopQuestion });
    return 0;
  });
  const stopShown = state.updateRequired || (state.loggedIn && careState.updateRequired);
  const questionKey = careState.member ? pageKey(memberKey(careState.member), 'update-stop', 'logout') : null;
  // Whose question: the bound member and role, or the unbound signed-in or signed-out stop.
  const questionId = !state.loggedIn ? 'signed-out' : questionKey ?? 'signed-in';
  const questionStore = questionKey && state.loggedIn
    ? { read: () => drafts.get<boolean>(questionKey) === true, write: (open: boolean) => (open ? drafts.put(questionKey, true) : drafts.remove(questionKey)) }
    : stopQuestionStore(state.loggedIn ? 'signed-in' : 'signed-out');
  // Until the start's version and care checks have answered, a restored question waits for its stop to come back.
  const stopSettled = !state.busy && !careState.busy;
  const [stopConfirming, setStopConfirming] = useSavedFlag(questionStore, questionId, stopShown, stopSettled);
  // A restored question waiting for its stop is not on screen, so Back stays Android's until the stop shows.
  useEffect(() => { back.question = stopShown && stopConfirming; pushBack(); }, [stopShown, stopConfirming]);

  useEffect(() => {
    session.start();
    void push.sync();
    void refreshInBackground();
    Linking.getInitialURL().then((url) => url && session.handleRedirect(url));
    const links = Linking.addEventListener('url', ({ url }) => session.handleRedirect(url));
    // Android keeps redirects that arrived before React was ready, such as after process death during login.
    const takeRedirects = () => Native.takeRedirects().forEach((url) => session.handleRedirect(url));
    takeRedirects();
    const native = Native.addListener('redirect', takeRedirects);
    const foreground = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      // iOS can miss a reconnect while suspended, so a foreground marked offline asks Fytorium once.
      if (Platform.OS === 'ios') void connection.probe();
      void push.sync();
      void refreshInBackground();
      care.returned();
    });
    return () => { links.remove(); native.remove(); foreground.remove(); };
  }, []);

  async function login() {
    const url = await session.loginUrl();
    if (!url) return;
    if (Platform.OS === 'android') {
      if (!Native.openLogin(url)) session.loginLaunchFailed();
      return;
    }
    try {
      const result = await WebBrowser.openAuthSessionAsync(url, REDIRECT_URI);
      if (result.type === 'success') session.handleRedirect(result.url);
    } catch {
      session.loginLaunchFailed();
    }
  }

  const copyDiagnostics = () => { void Clipboard.setStringAsync(session.copyDiagnostics(appVersion)); };
  const obtainium = Native.obtainiumPackage() ? () => { Native.openObtainium(); } : null;

  const deps = {
    care, photos, drafts, appVersion, serverVersion: state.serverVersion, serverVersionAt: state.serverVersionAt, online, busy: state.busy,
    logout: () => session.logout(), copyDiagnostics, moveTaskToBack: () => { Native.moveTaskToBack(); },
    setBackHandled,
  };
  const navigationTheme = { ...(scheme === 'dark' ? NavigationDark : NavigationLight), colors: {
    ...(scheme === 'dark' ? NavigationDark : NavigationLight).colors, primary: colors.primary, background: colors.background, card: colors.surface,
    text: colors.onSurface, border: colors.outlineVariant,
  } };

  const page = (content: React.ReactNode) => (
    <ScrollView testID="fytorium-root" style={{ backgroundColor: colors.background }} contentContainerStyle={styles.page}>
      <Text accessibilityRole="header" variant="headlineMedium" style={{ color: colors.onBackground }}>Fytorium</Text>
      {content}
    </ScrollView>
  );
  // W5a-P12: the stop shows while the version check says so, or while a data read's 426 has not been lifted by a
  // full refresh that succeeded.
  const stop = stopShown ? page(
    <UpdateStop confirming={stopConfirming} onConfirming={setStopConfirming} appVersion={appVersion} minimum={state.updateRequired ? state.minAppVersion : null}
      message={state.message ?? (state.busy || careState.busy ? null : dataStopMessage(careState))} busy={state.busy} online={online}
      onObtainium={obtainium} onCheckAgain={() => session.checkAgain(clock)} onLogout={() => session.logout()} />,
  ) : null;

  if (state.loggedIn) {
    // The update stop covers the shell instead of replacing it, so its stacks and drafts are there when it clears.
    return (
      <PaperProvider theme={theme}>
        <DepsProvider value={deps}>
          <ShellProvider>
            <Stoppable stop={stop} onBack={() => { if (!stopConfirming) return false; setStopConfirming(false); return true; }}>
              <View testID={stop ? undefined : 'fytorium-root'} style={{ flex: 1 }}>
                <ShellHost member={careState.member} theme={navigationTheme} />
              </View>
            </Stoppable>
          </ShellProvider>
        </DepsProvider>
        <StatusBar style="auto" />
      </PaperProvider>
    );
  }

  return (
    <PaperProvider theme={theme}>
      {stop ?? page(<LoginPage key={String(online)} busy={state.busy} message={state.message} online={online} onLogin={() => { void login(); }} />)}
      <StatusBar style="auto" />
    </PaperProvider>
  );
}

const styles = StyleSheet.create({ page: { flexGrow: 1, padding: 24, paddingTop: 64, gap: 24 } });
