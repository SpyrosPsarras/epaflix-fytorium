import { expect, test } from 'vitest';
import { iosMode } from '../../src/lib/ios';

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const oldIpad = 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1.2 Mobile/15E148 Safari/604.1';
const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

test.each([
  ['iPhone in Safari', { userAgent: iphone, maxTouchPoints: 5, standalone: false }, 'tab'],
  ['iPhone in a browser without the standalone flag', { userAgent: iphone, maxTouchPoints: 5 }, 'tab'],
  ['iPhone from the home screen', { userAgent: iphone, maxTouchPoints: 5, standalone: true }, 'home-screen'],
  ['older iPad in Safari', { userAgent: oldIpad, maxTouchPoints: 5, standalone: false }, 'tab'],
  ['iPad that reports itself as a Mac', { userAgent: mac, maxTouchPoints: 5, standalone: false }, 'tab'],
  ['iPad that reports itself as a Mac, from the home screen', { userAgent: mac, maxTouchPoints: 5, standalone: true }, 'home-screen'],
  ['Mac', { userAgent: mac, maxTouchPoints: 0 }, null],
  ['Android phone', { userAgent: android, maxTouchPoints: 5 }, null],
  ['Windows touch laptop', { userAgent: windows, maxTouchPoints: 10 }, null],
])('%s', (_, device, expected) => {
  expect(iosMode(device)).toBe(expected);
});
