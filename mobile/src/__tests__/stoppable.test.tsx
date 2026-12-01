import { useEffect, useState } from 'react';
import { BackHandler, Keyboard, Text, TextInput } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dialog, PaperProvider, Portal } from 'react-native-paper';
import { Stoppable } from '../shell/Stoppable';
import { QuestionDialog } from '../shell/guards';

function Form() {
  const [text, setText] = useState('');
  return (
    <>
      <TextInput testID="draft" value={text} onChangeText={setText} />
      <Portal>
        <Dialog visible><Dialog.Title>Discard changes?</Dialog.Title></Dialog>
      </Portal>
    </>
  );
}

const tree = (stop: React.ReactNode | null) => <PaperProvider><Stoppable stop={stop}><Form /></Stoppable></PaperProvider>;

test('the update stop covers the app and its open dialog without unmounting them, and the draft is there when it clears', async () => {
  const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined);
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  const view = await render(tree(null));
  await fireEvent.changeText(screen.getByTestId('draft'), 'Kept');
  expect(screen.getByText('Discard changes?')).toBeTruthy();
  await view.rerender(tree(<Text>Update Fytorium</Text>));
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Update Fytorium')).toBeTruthy();
  expect(screen.queryByTestId('draft')).toBeNull();
  expect(screen.queryByText('Discard changes?')).toBeNull();
  expect(screen.getByText('Discard changes?', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByTestId('draft', { includeHiddenElements: true }).props.value).toBe('Kept');
  await view.rerender(tree(null));
  expect(screen.getByTestId('draft').props.value).toBe('Kept');
  expect(screen.getByText('Discard changes?')).toBeTruthy();
  exit.mockRestore();
  dismiss.mockRestore();
});

test('Back over the stop closes its open question first and leaves the app only after', async () => {
  const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
  const add = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    handlers.push(handler);
    return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
  });
  const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined);
  let open = true;
  await render(<PaperProvider><Stoppable stop={<Text>Update Fytorium</Text>} onBack={() => { if (!open) return false; open = false; return true; }}><Text>Today</Text></Stoppable></PaperProvider>);
  const press = () => [...handlers].reverse().some((handler) => handler({} as never));
  expect(press()).toBe(true);
  expect(open).toBe(false);
  expect(exit).not.toHaveBeenCalled();
  press();
  expect(exit).toHaveBeenCalledTimes(1);
  add.mockRestore();
  exit.mockRestore();
});

test('a shell question raised under the stop waits hidden and does not take Back from it', async () => {
  const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
  const add = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    handlers.push(handler);
    return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
  });
  const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined);
  const stay = jest.fn();
  const question = { title: 'Discard changes?', body: 'Synthetic', stay: 'Keep editing', leave: 'Discard' };
  const shown = (q: typeof question | null, stop: React.ReactNode | null) => (
    <PaperProvider><Stoppable stop={stop}><QuestionDialog question={q} onStay={stay} onLeave={() => undefined} /></Stoppable></PaperProvider>
  );
  const view = await render(shown(null, <Text>Update Fytorium</Text>));
  await view.rerender(shown(question, <Text>Update Fytorium</Text>));
  [...handlers].reverse().some((handler) => handler({} as never));
  expect(stay).not.toHaveBeenCalled();
  expect(exit).toHaveBeenCalledTimes(1);
  await view.rerender(shown(question, null));
  expect(screen.getByText('Discard changes?')).toBeTruthy();
  add.mockRestore();
  exit.mockRestore();
});

test('a handler the covered shell adds after the stop came still runs after the stop\'s', async () => {
  const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
  const add = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    handlers.push(handler);
    return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
  });
  const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined);
  const inner = jest.fn(() => true);
  function Rebuilt() {
    useEffect(() => { const subscription = BackHandler.addEventListener('hardwareBackPress', inner); return () => subscription.remove(); }, []);
    return <Text>Rebuilt</Text>;
  }
  const stop = <Text>Update Fytorium</Text>;
  const view = await render(<PaperProvider><Stoppable stop={stop}><Text>Today</Text></Stoppable></PaperProvider>);
  await view.rerender(<PaperProvider><Stoppable stop={stop}><Rebuilt /></Stoppable></PaperProvider>);
  [...handlers].reverse().some((handler) => handler({} as never));
  expect(inner).not.toHaveBeenCalled();
  expect(exit).toHaveBeenCalledTimes(1);
  add.mockRestore();
  exit.mockRestore();
});
