import { statusText } from '../shell/context';

const at = (text: string) => new Date(text).getTime();

test('Offline names the day of the last good read when it was not today, across local midnight', () => {
  const lastUpdated = at('2026-11-26T23:50:00');
  expect(statusText({ offline: true, serverUnavailable: false, lastUpdated }, new Date('2026-11-26T23:59:00'))).toBe('Offline · updated 23:50');
  expect(statusText({ offline: true, serverUnavailable: false, lastUpdated }, new Date('2026-11-27T00:01:00'))).toBe('Offline · updated Thu 26 Nov 23:50');
  expect(statusText({ offline: true, serverUnavailable: false, lastUpdated: null })).toBe('Offline');
  expect(statusText({ offline: false, serverUnavailable: true, lastUpdated })).toBe("Fytorium isn't responding");
  expect(statusText({ offline: false, serverUnavailable: false, lastUpdated })).toBe('');
});
