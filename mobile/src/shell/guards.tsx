import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useNavigation, usePreventRemove, useRoute, type NavigationAction } from '@react-navigation/native';
import { Button, Dialog, Portal, Text } from 'react-native-paper';
import { useCovered, useDraft, useTab, useTabShown } from './context';
import type { TabName } from './routes';

export type Question = { title: string; body: string; stay: string; leave: string };
export const DISCARD: Question = {
  title: 'Discard changes?', body: 'Your changes on this page are not saved.', stay: 'Keep editing', leave: 'Discard',
};

export type Hidden = { tab: TabName; question: Question };

// What a tab tap, reselect, notification tap or "View imported plants" asked for while a save was in flight (W6-P21).
export type Intent = { kind: 'home' } | { kind: 'tab'; tab: string } | { kind: 'run'; run(): void };

type Shell = {
  // W6-P21: pages with a save, delete or upload in flight; tab changes wait for them.
  saving: Set<string>;
  // W6-P26: pages with unsaved changes, so log out can ask about one that a tab tap hid.
  dirty: Map<string, Hidden>;
  setDirty(page: string, entry: Hidden | null): void;
  // Called when the set of pages with changes changes.
  watchDirty(listener: () => void): void;
  // Pages whose question was already answered with leave elsewhere (W6-P15); they close without asking again.
  discarded: Set<string>;
  setSaving(page: string, saving: boolean): void;
  // The one request waiting for the saves to end; a later one replaces it.
  pending: Intent | null;
  // Runs the request now, or keeps it until every save has ended.
  request(intent: Intent): void;
  // How the mounted shell carries out a navigation request, and what it does when one is held.
  setExecutor(execute: (intent: Intent) => void, held?: (intent: Intent) => void): void;
};

const ShellContext = createContext<Shell | null>(null);

function createShell(): Shell {
  const saving = new Set<string>();
  const dirty = new Map<string, Hidden>();
  let execute = (intent: Intent) => { if (intent.kind === 'run') intent.run(); };
  let dirtyChanged = () => undefined as void;
  let held = (_intent: Intent) => undefined as void;
  const shell: Shell = {
    saving,
    dirty,
    discarded: new Set<string>(),
    pending: null,
    request(intent) {
      if (saving.size > 0) { shell.pending = intent; held(intent); }
      else execute(intent);
    },
    setExecutor(next, onHeld) { execute = next; held = onHeld ?? (() => undefined); },
    setDirty(page, entry) {
      if (entry) dirty.set(page, entry); else dirty.delete(page);
      dirtyChanged();
    },
    watchDirty(listener) { dirtyChanged = listener; },
    setSaving(page, value) {
      if (value) saving.add(page); else saving.delete(page);
      if (saving.size === 0 && shell.pending) {
        const intent = shell.pending;
        shell.pending = null;
        execute(intent);
      }
    },
  };
  return shell;
}

export function ShellProvider({ children }: { children: ReactNode }) {
  const [shell] = useState(createShell);
  return <ShellContext.Provider value={shell}>{children}</ShellContext.Provider>;
}

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error('No shell');
  return shell;
}

// A page reports its request in flight; the shell holds tab taps, reselects and notification taps until it ends.
export function useSaving(page: string, saving: boolean) {
  const shell = useShell();
  useEffect(() => {
    shell.setSaving(page, saving);
    return () => shell.setSaving(page, false);
  }, [shell, page, saving]);
}

// W6-P18: a page with changes asks before it closes, whatever closes it: Back, the arrow, a reselect or a notification tap.
// Hiding it behind another tab or page never asks.
export function LeaveGuard({ dirty, question = DISCARD, onLeave }: { dirty: boolean; question?: Question; onLeave?: () => void }) {
  const navigation = useNavigation();
  const shell = useShell();
  const tab = useTab();
  const route = useRoute();
  // The open question and what it would close survive Android recreating the activity, as Kotlin's do.
  const [pending, setPending] = useDraft<NavigationAction | null>('leave', null);
  const [leaving, setLeaving] = useState<NavigationAction | null>(null);
  // The question stays saved while its tab is hidden.
  const focused = useTabShown();
  const covered = useCovered();
  useEffect(() => {
    shell.setDirty(route.key, dirty ? { tab, question } : null);
    return () => shell.setDirty(route.key, null);
  }, [shell, route.key, dirty, tab, question]);
  usePreventRemove(dirty && !leaving, useCallback(({ data }: { data: { action: NavigationAction } }) => {
    if (shell.discarded.has(route.key)) setLeaving(data.action); else setPending(data.action);
  }, [shell, route.key]));
  // The confirmed action runs once the guard is off, so it is not stopped again.
  // An action saved before Android recreated the activity names the old stack's key; the page's stack has a new one.
  useEffect(() => {
    const stack = navigation.getState()?.key;
    if (leaving) navigation.dispatch(leaving.target && stack ? { ...leaving, target: stack } : leaving);
  }, [leaving, navigation]);
  return (
    <Portal>
      <Dialog visible={pending !== null && focused && !covered} onDismiss={() => setPending(null)}>
        <Dialog.Title accessibilityRole="header">{question.title}</Dialog.Title>
        <Dialog.Content><Text>{question.body}</Text></Dialog.Content>
        <Dialog.Actions>
          <Button onPress={() => setPending(null)} contentStyle={{ minHeight: 48 }}>{question.stay}</Button>
          <Button
            onPress={() => {
              onLeave?.();
              setLeaving(pending);
              setPending(null);
            }}
            contentStyle={{ minHeight: 48 }}>
            {question.leave}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

// The question a hidden page with changes asks, shown on its own (log out with a form left open in another tab).
export function QuestionDialog({ question, onStay, onLeave }: { question: Question | null; onStay(): void; onLeave(): void }) {
  const covered = useCovered();
  return (
    <Portal>
      <Dialog visible={question !== null && !covered} onDismiss={onStay}>
        <Dialog.Title accessibilityRole="header">{question?.title}</Dialog.Title>
        <Dialog.Content><Text>{question?.body}</Text></Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onStay} contentStyle={{ minHeight: 48 }}>{question?.stay}</Button>
          <Button onPress={onLeave} contentStyle={{ minHeight: 48 }}>{question?.leave}</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}
