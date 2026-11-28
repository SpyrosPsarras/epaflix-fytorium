import { openHomeSubscriber } from '../push/openHome';

function fakeNative() {
  let pending = false;
  let listener: (() => void) | null = null;
  return {
    tap() { pending = true; listener?.(); },
    consumeOpenHome() { const was = pending; pending = false; return was; },
    addListener(_event: 'openHome', next: () => void) { listener = next; return { remove() { listener = null; } }; },
  };
}

test('a tap that arrives while the shell subscribes opens Today exactly once', async () => {
  for (const when of ['before', 'during', 'after'] as const) {
    const native = fakeNative();
    const opened = jest.fn();
    if (when === 'before') native.tap();
    const subscribe = openHomeSubscriber({
      consumeOpenHome: () => native.consumeOpenHome(),
      addListener: (event, next) => { const subscription = native.addListener(event, next); if (when === 'during') native.tap(); return subscription; },
    }, true);
    const stop = subscribe(opened);
    if (when === 'after') native.tap();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect({ when, calls: opened.mock.calls.length }).toEqual({ when, calls: 1 });
    stop();
  }
});
