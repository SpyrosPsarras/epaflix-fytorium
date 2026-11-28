import { CommonActions, StackActions, createNavigationContainerRef } from '@react-navigation/native';

export const navigation = createNavigationContainerRef();

export function stackOf(tab: string) {
  return navigation.getRootState()?.routes.find((route) => route.name === tab)?.state;
}

// A reselect (W6-P6) or a notification tap (W6-P16) closes the pages over the shown tab's root; their questions
// ask first. The action goes to the focused stack rather than to a saved key, which a restored stack replaces.
export function popToRoot(tab: string) {
  const state = navigation.getRootState();
  if (state?.routes[state.index]?.name !== tab) return;
  if ((stackOf(tab)?.routes?.length ?? 0) > 1) navigation.dispatch(StackActions.popToTop());
}

// Saved states bring signals back from earlier processes, so a new one must not repeat any of them.
let signal = 0;
// W6-P6 at a root, and W6-P15: the root scrolls to the top and saves that, and the Plants grid can drop its search.
export function rootToTop(tab: string, clearSearch = false) {
  const stack = stackOf(tab);
  const root = stack?.routes?.[0];
  if (!stack?.key || !root?.key) return;
  signal = Math.max(signal + 1, Date.now());
  navigation.dispatch({ ...CommonActions.setParams({ top: signal, ...(clearSearch ? { clear: signal } : {}) }), source: root.key, target: stack.key });
}

// W6-P6: a reselect closes the pages over the root or, at the root, goes to the top.
export function reselect(tab: string) {
  if ((stackOf(tab)?.routes?.length ?? 1) > 1) popToRoot(tab);
  else rootToTop(tab);
}
