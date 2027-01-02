import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const [light, dark] = readFileSync('src/lib/theme.css', 'utf8').split('@media (prefers-color-scheme: dark)').map(block =>
  Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value])));
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + .05) / (low + .05);
}
const pairs = [['text', 'background'], ['text', 'card'], ['text', 'field'], ['muted', 'background'], ['muted', 'card'], ['muted', 'placeholder'], ['primary', 'background'], ['primary', 'card'],
  ['on-primary', 'primary'], ['on-selected', 'selected'], ['error', 'background'], ['error', 'card'], ['on-error', 'error'], ['on-receipt', 'receipt'], ['receipt-action', 'receipt']];

test.each([['light', light], ['dark', dark]] as const)('%s theme text has a contrast of at least 4.5', (_, theme) => {
  for (const [text, behind] of pairs) expect(contrast(theme[text], theme[behind]), `${text} on ${behind}`).toBeGreaterThanOrEqual(4.5);
});
test('both themes define the same colours', () => {
  expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
});
test('pages use theme variables instead of their own colours', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.svelte')).map(file => 'src/' + file);
  for (const file of files) expect(readFileSync(file, 'utf8').split('<style>')[1] ?? '', file).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:white|black)\b(?!-)|rgba?\(/i);
});
