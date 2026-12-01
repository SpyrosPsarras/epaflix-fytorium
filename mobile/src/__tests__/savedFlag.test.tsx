import { Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { Drafts } from '../data/drafts';
import { useSavedFlag } from '../shell/context';
import { nodeDb } from './helpers/nodeDb';

function Question({ drafts, flagKey, onReady }: { drafts: Drafts; flagKey: string | null; onReady(set: (value: boolean) => void): void }) {
  const [open, setOpen] = useSavedFlag(drafts, flagKey);
  onReady(setOpen);
  return <Text testID="open">{String(open)}</Text>;
}

test('the update stop question comes back after recreation, and goes with its draft', async () => {
  const drafts = new Drafts(nodeDb());
  let set!: (value: boolean) => void;
  const first = await render(<Question drafts={drafts} flagKey="m1.owner/update-stop/logout" onReady={(next) => { set = next; }} />);
  await act(async () => set(true));
  await first.unmount();
  const again = await render(<Question drafts={drafts} flagKey="m1.owner/update-stop/logout" onReady={(next) => { set = next; }} />);
  expect(screen.getByTestId('open').props.children).toBe('true');
  await act(async () => set(false));
  await again.unmount();
  await render(<Question drafts={drafts} flagKey="m1.owner/update-stop/logout" onReady={(next) => { set = next; }} />);
  expect(screen.getByTestId('open').props.children).toBe('false');
});

test('signed out, the question is not saved', async () => {
  const drafts = new Drafts(nodeDb());
  let set!: (value: boolean) => void;
  await render(<Question drafts={drafts} flagKey={null} onReady={(next) => { set = next; }} />);
  await act(async () => set(true));
  expect(screen.getByTestId('open').props.children).toBe('true');
  expect(drafts.get('null')).toBeNull();
});
