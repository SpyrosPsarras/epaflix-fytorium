import { AppRegistry, Platform } from 'react-native';
import { registerRootComponent } from 'expo';
import * as diagnostics from './src/diagnostics';
import { installCrashHandler } from './src/crash';
import { refreshInBackground } from './src/refresh';
import { background, BACKGROUND_TASK, care, connection, credentials, readNetworkNow } from './src/services';
import { reconcileStart } from './src/session/start';
import App from './src/App';

installCrashHandler(ErrorUtils, () => diagnostics.record('APP_CRASH'));
// The activity's NetInfo listener goes when it unmounts, so a wake in a process kept since then reads the network
// itself first. A reconnect it finds starts the read, which the wake joins; otherwise it queues its own read after
// one already running, which may have been answered before the change that woke it.
AppRegistry.registerHeadlessTask('FytoriumRefresh', () => async () => {
  const wasOnline = connection.online();
  readNetworkNow();
  await refreshInBackground({ join: !wasOnline && connection.online() });
});
if (Platform.OS === 'ios') {
  const TaskManager = require('expo-task-manager') as typeof import('expo-task-manager');
  const BackgroundTask = require('expo-background-task') as typeof import('expo-background-task');
  TaskManager.defineTask(BACKGROUND_TASK, async () => {
    // A wake in a process that missed a reconnect while suspended still sees Offline; ask Fytorium first.
    await connection.probe();
    await refreshInBackground({ join: true });
    return BackgroundTask.BackgroundTaskResult.Success;
  });
}
// After the iOS task exists, since registering an undefined task fails.
reconcileStart({ signedIn: credentials.tokens() !== null, care, background });
registerRootComponent(App);
