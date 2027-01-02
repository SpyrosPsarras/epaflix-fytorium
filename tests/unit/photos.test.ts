import { expect, test } from 'vitest';
import { photoName, type PhotoUpdate } from '../../src/lib/photos';

const photo = (id: string, plant_id: string, taken_on: string) => ({ id, plant_id, plant_name: 'Synthetic ' + plant_id, taken_on }) as PhotoUpdate;

test('a photo is named by its date and plant, and by its place when the plant has more from that day', () => {
  const photos = [photo('a', 'fern', '2026-11-15'), photo('b', 'fern', '2026-11-15'), photo('c', 'ivy', '2026-11-15'), photo('d', 'fern', '2026-10-03')];
  expect(photos.map(item => photoName(item, photos))).toEqual([
    "Synthetic fern's photo 1 of 2 from 15 Nov 2026",
    "Synthetic fern's photo 2 of 2 from 15 Nov 2026",
    'the 15 Nov 2026 photo of Synthetic ivy',
    'the 3 Oct 2026 photo of Synthetic fern',
  ]);
});
