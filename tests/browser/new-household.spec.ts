import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { logIn } from './helpers/login';
import { addPlantForSite } from './helpers/plants';

test('a new account gets its own empty household and sets its time zone on a phone', async ({ page, browser }, testInfo) => {
  const suffix = randomUUID();
  const siteName = 'First household room ' + suffix;
  const plantName = 'First household fern ' + suffix;
  await logIn(page, 'synthetic-browser-owner');
  expect((await page.request.post('/api/sites', { data: { name: siteName, location: 'indoor', light: 'part_sun', humidity: 'normal', grow_light: false, draft: false } })).status()).toBe(201);
  await addPlantForSite(page.request, siteName, plantName);

  const context = await browser.newContext({ ...testInfo.project.use, baseURL: 'http://app:3000' });
  try {
    const other = await context.newPage();
    await logIn(other, 'synthetic-new-household-' + suffix);
    await expect(other.getByRole('heading', { name: 'Add your first plant', exact: true })).toBeVisible();
    await expect(other.getByRole('link', { name: 'Import from Planta', exact: true })).toHaveAttribute('href', '/import');
    await other.goto('/plants');
    await expect(other.getByRole('heading', { name: 'Plants', exact: true })).toBeVisible();
    await expect(other.getByText(plantName)).toHaveCount(0);

    await other.goto('/settings');
    const zone = other.getByLabel('Household time zone', { exact: true });
    await zone.selectOption('Europe/Athens');
    await other.getByRole('button', { name: 'Save time zone', exact: true }).click();
    await expect(other.getByText('Time zone saved.', { exact: true })).toBeVisible();
    await other.reload();
    await expect(zone).toHaveValue('Europe/Athens');
    expect(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await other.goto('/settings/notifications');
    await expect(other.getByText('Time zone: Europe/Athens.')).toBeVisible();
  } finally { await context.close(); }

  await page.goto('/settings/notifications');
  await expect(page.getByText('Time zone: Europe/Athens.')).toHaveCount(0);
});
