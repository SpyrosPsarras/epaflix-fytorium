import { AppRegistry, Platform } from 'react-native';
import { registerRootComponent } from 'expo';
import * as diagnostics from './src/diagnostics';
import { installCrashHandler } from './src/crash';
import { backgroundWake } from './src/wake';
import { background, BACKGROUND_TASK, care, connection, credentials, readNetworkNow } from './src/services';
import { reconcileStart } from './src/session/start';
import App from './src/App';

installCrashHandler(ErrorUtils, () => diagnostics.record('APP_CRASH'));
const signedIn = () => credentials.tokens() !== null;
// The activity's NetInfo listener goes when it unmounts, so a wake in a process kept since then reads the network
// itself first.
AppRegistry.registerHeadlessTask('FytoriumRefresh', () => () => backgroundWake({ care, signedIn, readNetwork: readNetworkNow }));
if (Platform.OS === 'ios') {
  const TaskManager = require('expo-task-manager') as typeof import('expo-task-manager');
  const BackgroundTask = require('expo-background-task') as typeof import('expo-background-task');
  TaskManager.defineTask(BACKGROUND_TASK, async () => {
    // A wake in a process that missed a reconnect while suspended still sees Offline; ask Fytorium first.
    await backgroundWake({ care, signedIn, readNetwork: () => connection.probe() });
    return BackgroundTask.BackgroundTaskResult.Success;
  });
}
// After the iOS task exists, since registering an undefined task fails.
reconcileStart({ signedIn: credentials.tokens() !== null, care, background });
registerRootComponent(App);
