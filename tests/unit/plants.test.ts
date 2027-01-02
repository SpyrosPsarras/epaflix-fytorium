import { expect, test } from 'vitest';
import { lateDaysByPlant, lateLabel, plantsBySite, type Plant } from '../../src/lib/plants';
import type { TaskList } from '../../src/lib/tasks';

const plant = (id: string, site_id: string | null, site_name: string | null) => ({ id, site_id, site_name }) as Plant;

test('plants group by site id under sites sorted by name, with plants without a site last', () => {
  const groups = plantsBySite([
    plant('a', null, null), plant('b', 's2', 'terrace'), plant('c', 's1', 'Balcony'), plant('d', 's3', 'Balcony'), plant('e', 's2', 'terrace'),
  ]);
  expect(groups.map(group => [group.siteName, group.plants.map(item => item.id)])).toEqual([
    ['Balcony', ['c']], ['Balcony', ['d']], ['terrace', ['b', 'e']], [null, ['a']],
  ]);
});

test('a plant is as late as its latest pending task, and completed tasks do not count', () => {
  const tasks = { sections: [
    { tasks: [{ plant_id: 'a', status: 'due', lateDays: 3 }, { plant_id: 'b', status: 'due', lateDays: 9, completed_event: {} }] },
    { tasks: [{ plant_id: 'a', status: 'due', lateDays: 12 }, { plant_id: 'c', status: 'due', lateDays: 0 }, { plant_id: 'd', status: 'not_applicable' }] },
  ] } as unknown as TaskList;
  expect(lateDaysByPlant(tasks)).toEqual({ a: 12 });
});

test.each([[1, '1d late'], [59, '59d late'], [60, '2mo late'], [95, '3mo late']])('%d days reads "%s"', (days, label) => {
  expect(lateLabel(days)).toBe(label);
});
