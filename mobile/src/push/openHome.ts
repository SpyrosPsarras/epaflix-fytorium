type Source = {
  consumeOpenHome(): boolean;
  addListener(event: 'openHome', listener: () => void): { remove(): void };
};

// W6-P16 notification taps. Android keeps a tap natively until it is taken once, and its event only says "check".
// The listener is attached before the pending tap is taken, so a tap that lands in between is never left waiting.
export function openHomeSubscriber(native: Source, android: boolean) {
  return (listener: () => void) => {
    const take = () => { if (native.consumeOpenHome()) listener(); };
    const subscription = native.addListener('openHome', android ? take : listener);
    if (native.consumeOpenHome()) setTimeout(listener, 0);
    return () => subscription.remove();
  };
}
