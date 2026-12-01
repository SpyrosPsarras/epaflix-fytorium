import { useEffect, useRef, type ReactNode } from 'react';
import { BackHandler, Keyboard, StyleSheet, View } from 'react-native';
import { Portal } from 'react-native-paper';
import { CoveredContext } from './context';

// Keeps the app mounted under a full-screen stop: nothing under it can be touched, typed into, read by a screen
// reader or reached with Back, including its dialogs, and its state is still there when the stop clears.
// Back over the stop goes to onBack first, which closes the stop's own question.
export function Stoppable({ stop, onBack, children }: { stop: ReactNode | null; onBack?: () => boolean; children: ReactNode }) {
  const stopped = stop !== null;
  const onBackRef = useRef(onBack);
  useEffect(() => { onBackRef.current = onBack; });
  useEffect(() => { if (stopped) Keyboard.dismiss(); }, [stopped]);
  // Added again after every render, after the children's effects, so a handler the covered shell adds later (a
  // navigator rebuilt for a new role) never runs before it.
  useEffect(() => {
    if (!stopped) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!onBackRef.current?.()) BackHandler.exitApp();
      return true;
    });
    return () => subscription.remove();
  });
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} pointerEvents={stopped ? 'none' : 'auto'}
        importantForAccessibility={stopped ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={stopped}>
        {/* The shell's dialogs render here, under the stop, not at the app's own portal host above it. */}
        <CoveredContext.Provider value={stopped}><Portal.Host>{children}</Portal.Host></CoveredContext.Provider>
      </View>
      {stopped && <View style={StyleSheet.absoluteFill}>{stop}</View>}
    </View>
  );
}
