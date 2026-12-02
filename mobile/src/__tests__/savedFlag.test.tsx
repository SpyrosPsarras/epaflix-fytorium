import { Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { appTakesBack, createBackFlag, useSavedFlag } from '../shell/context';

function memoryStore() {
  const saved = new Map<string, boolean>();
  const of = (id: string) => ({ read: () => saved.get(id) === true, write: (open: boolean) => { if (open) saved.set(id, true); else saved.delete(id); } });
  return { saved, of };
}

function Question({ store, id, shown, settled = true }: {
  store: ReturnType<ReturnType<typeof memoryStore>['of']> | null; id: string | null; shown: boolean; settled?: boolean;
}) {
  const [open, set] = useSavedFlag(store, id, shown, settled);
  return <Text testID="open" onPress={() => set(true)}>{String(open)}</Text>;
}
const open = () => screen.getByTestId('open').props.children;

test('the update stop question comes back after recreation while its stop shows', async () => {
  const stores = memoryStore();
  const first = await render(<Question store={stores.of('m1.owner')} id="m1.owner" shown />);
  await act(async () => { fireEvent.press(screen.getByTestId('open')); });
  await first.unmount();
  await render(<Question store={stores.of('m1.owner')} id="m1.owner" shown />);
  expect(open()).toBe('true');
});

test('the question closes and forgets its answer when the stop stops showing', async () => {
  const stores = memoryStore();
  const view = await render(<Question store={stores.of('m1.owner')} id="m1.owner" shown />);
  await act(async () => { fireEvent.press(screen.getByTestId('open')); });
  await view.rerender(<Question store={stores.of('m1.owner')} id="m1.owner" shown={false} />);
  await view.rerender(<Question store={stores.of('m1.owner')} id="m1.owner" shown />);
  expect(open()).toBe('false');
  expect(stores.saved.size).toBe(0);
});

test('another member or role starts with the question closed', async () => {
  const stores = memoryStore();
  const view = await render(<Question store={stores.of('m1.owner')} id="m1.owner" shown />);
  await act(async () => { fireEvent.press(screen.getByTestId('open')); });
  await view.rerender(<Question store={stores.of('m1.sitter')} id="m1.sitter" shown />);
  expect(open()).toBe('false');
});

test('a restored question waits for the start checks: it stays if its stop comes back and goes if not', async () => {
  const stores = memoryStore();
  stores.of('m1.owner').write(true);
  const back = await render(<Question store={stores.of('m1.owner')} id="m1.owner" shown={false} settled={false} />);
  expect(open()).toBe('true');
  await back.rerender(<Question store={stores.of('m1.owner')} id="m1.owner" shown settled />);
  expect(open()).toBe('true');
  await back.unmount();

  const gone = await render(<Question store={stores.of('m1.owner')} id="m1.owner" shown={false} settled={false} />);
  await gone.rerender(<Question store={stores.of('m1.owner')} id="m1.owner" shown={false} settled />);
  expect(open()).toBe('false');
  expect(stores.saved.size).toBe(0);
});

test('Back goes to the app for the stop question only while its stop shows, so a restored question waiting for it leaves Back to Android', () => {
  expect(appTakesBack({ shell: false, stopShown: false, questionOpen: true })).toBe(false);
  expect(appTakesBack({ shell: false, stopShown: true, questionOpen: true })).toBe(true);
  expect(appTakesBack({ shell: false, stopShown: true, questionOpen: false })).toBe(false);
  expect(appTakesBack({ shell: true, stopShown: false, questionOpen: false })).toBe(true);
  expect(appTakesBack({ shell: true, stopShown: true, questionOpen: false })).toBe(false);
  expect(appTakesBack({ shell: true, stopShown: true, questionOpen: true })).toBe(true);
});

test('what Android hears with Find open: the shell takes Back, the stop gives it back, its question takes it while open', () => {
  const sent: boolean[] = [];
  const back = createBackFlag((value) => sent.push(value));
  back.shell(true);
  back.stop(true, false);
  back.stop(true, true);
  back.stop(true, false);
  back.stop(false, false);
  expect(sent).toEqual([true, false, true, false, true]);
});
