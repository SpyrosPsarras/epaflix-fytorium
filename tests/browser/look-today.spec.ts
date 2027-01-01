import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { logIn } from './helpers/login';
import { addPlantForSite, openCare } from './helpers/plants';

test('temporary: Today, Upcoming and care rows in light and dark', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 360, height: 800 });
  const subject = 'synthetic-look-' + randomUUID();
  const shot = async (target: Page, name: string, fullPage = false) => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await target.emulateMedia({ colorScheme });
      await target.waitForTimeout(300);
      await target.screenshot({ path: testInfo.outputPath(`look-${name}-${colorScheme}.png`), fullPage });
    }
  };
  try {
    await page.request.post('/__test/clock', { data: { action: 'set', at: '2026-05-01T12:00:00Z' } });
    await logIn(page, subject);
    await shot(page, 'no-plants');
    for (const name of ['Living room', 'Kitchen']) expect((await page.request.post('/api/sites', { data: { name, location: 'indoor', light: 'part_sun', humidity: 'normal', grow_light: false, draft: false } })).status()).toBe(201);
    const names = ['Fern', 'Monstera', 'Calathea', 'Pothos', 'Aloe', 'Peace lily'];
    for (const [i, name] of names.entries()) await addPlantForSite(page.request, i % 2 ? 'Kitchen' : 'Living room', name);
    const plants = await (await page.request.get('/api/plants')).json();
    const id = (name: string) => plants.find((plant: { display_name: string }) => plant.display_name === name).id;
    for (const [i, name] of names.slice(0, 4).entries()) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="hsl(${35 + i * 12} 35% 78%)"/><path d="M200 330V120M200 210q-90-10-110-80 90 0 110 80M200 250q90-10 110-80-90 0-110 80" stroke="#4e7a3a" stroke-width="10" fill="#5f9148"/><rect x="155" y="310" width="90" height="70" fill="#a9583a"/></svg>`;
      const response = await page.request.post(`/api/plants/${id(name)}/photos`, { headers: { origin: 'http://app:3000' }, multipart: { photo: { name: 'synthetic.jpg', mimeType: 'image/jpeg', buffer: await sharp(Buffer.from(svg)).jpeg().toBuffer() } } });
      expect(response.status(), await response.text()).toBeLessThan(300);
    }
    await page.goto('/');
    await shot(page, 'today-due');
    await page.request.post('/__test/clock', { data: { action: 'set', at: '2026-07-05T12:00:00Z' } });
    await logIn(page, subject);
    const row = (type: string, name: string) => page.locator(`article[data-task-type="${type}"]`).filter({ has: page.getByRole('link', { name, exact: true }) });
    await expect(row('water', 'Fern')).toContainText('2mo late');
    await shot(page, 'today-late');
    await row('water', 'Monstera').getByRole('button', { name: 'Snooze 2 days', exact: true }).click();
    await row('water', 'Calathea').getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByText('Watered Calathea', { exact: true })).toBeVisible();
    await shot(page, 'today-receipt');
    await shot(page, 'today-full', true);
    await page.getByRole('button', { name: 'Task view', exact: true }).click();
    await shot(page, 'task-view');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.goto('/upcoming');
    await shot(page, 'upcoming', true);
    await page.goto('/plants/' + id('Calathea'));
    await openCare(page, 'Repot');
    await page.getByRole('heading', { name: 'Care', exact: true }).evaluate(element => element.scrollIntoView());
    await shot(page, 'plant-care');
    for (const plant of plants) expect((await page.request.post(`/api/plants/${plant.id}/tasks/complete-all`, { data: { request_id: randomUUID() } })).ok()).toBe(true);
    await page.request.post('/__test/clock', { data: { action: 'set', at: '2026-07-06T12:00:00Z' } });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Nothing to do today', exact: true })).toBeVisible();
    await shot(page, 'empty-day');
  } finally {
    await page.request.post('/__test/clock', { data: { action: 'reset' } });
  }
});
