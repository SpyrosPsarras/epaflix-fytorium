import { Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useSavedFlag } from '../shell/context';

function memoryStore() {
  const saved = new Map<string, boolean>();
  const of = (id: string) => ({ read: () => saved.get(id) === true, write: (open: boolean) => { if (open) saved.set(id, true); else saved.delete(id); } });
  return { saved, of };
}

function Question({ store, id, shown }: { store: ReturnType<ReturnType<typeof memoryStore>['of']> | null; id: string | null; shown: boolean }) {
  const [open, set] = useSavedFlag(store, id, shown);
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
