import { devices, expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { logIn } from './helpers/login';
import { addPlantForSite } from './helpers/plants';

const homeHint = (page: Page) => page.getByRole('complementary', { name: 'Add to home screen', exact: true });
const enable = (page: Page) => page.getByRole('button', { name: 'Enable notifications on this device', exact: true });
const tabHelp = (page: Page) => page.getByText('Tap Share, then Add to Home Screen.', { exact: true });
const versionHelp = (page: Page) => page.getByText('Notifications need iOS 16.4 or later. Update iOS, then open Fytorium from the home screen again.', { exact: true });

async function openFromHomeScreen(page: Page) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
}

async function addSite(page: Page) {
  const name = 'iPhone room ' + randomUUID();
  expect((await page.request.post('/api/sites', { data: { name, location: 'indoor', light: 'part_sun', humidity: 'normal', grow_light: false, draft: false } })).status()).toBe(201);
  return name;
}

test.beforeEach(async ({ page }) => {
  // WebKit hides randomUUID on plain HTTP and has no flag to trust the test host. Deployments use HTTPS.
  await page.addInitScript(() => {
    crypto.randomUUID ??= () => {
      const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
    };
  });
});

test('a Safari tab explains the home screen, and the Home hint stays dismissed', async ({ page }) => {
  await logIn(page, 'synthetic-browser-owner');
  await expect(homeHint(page)).toContainText('tap Share, then Add to Home Screen');
  await homeHint(page).getByRole('link', { name: 'Notifications', exact: true }).click();
  await expect(tabHelp(page)).toBeVisible();
  await expect(enable(page)).toHaveCount(0);
  await expect(page.getByText('This browser does not support Web Push')).toHaveCount(0);
  await page.goto('/');
  await homeHint(page).getByRole('button', { name: 'Do not show again', exact: true }).click();
  await expect(homeHint(page)).toHaveCount(0);
  await page.goto('/settings/notifications');
  await expect(tabHelp(page)).toBeVisible();
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await expect(homeHint(page)).toHaveCount(0);
});

test('the home screen app hides the hints and asks for iOS 16.4 without Web Push', async ({ page }) => {
  await openFromHomeScreen(page);
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'PushManager'); });
  await logIn(page, 'synthetic-browser-owner');
  await page.goto('/settings/notifications');
  await expect(versionHelp(page)).toBeVisible();
  await expect(tabHelp(page)).toHaveCount(0);
  await expect(enable(page)).toHaveCount(0);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await expect(homeHint(page)).toHaveCount(0);
});

test('the home screen app with Web Push offers to enable notifications', async ({ page }) => {
  await openFromHomeScreen(page);
  await page.addInitScript(() => {
    for (const [target, name] of [[window, 'Notification'], [window, 'PushManager'], [navigator, 'serviceWorker']] as const) {
      if (!(name in target)) Object.defineProperty(target, name, { value: {} });
    }
  });
  await logIn(page, 'synthetic-browser-owner');
  await page.goto('/settings/notifications');
  await page.waitForLoadState('networkidle');
  await expect(enable(page)).toBeVisible();
  await expect(versionHelp(page)).toHaveCount(0);
  await expect(tabHelp(page)).toHaveCount(0);
});

test.describe('another phone', () => {
  test.use({ userAgent: devices['Pixel 7'].userAgent });
  test('shows no iPhone text', async ({ page }) => {
    await logIn(page, 'synthetic-browser-owner');
    await page.waitForLoadState('networkidle');
    await expect(homeHint(page)).toHaveCount(0);
    await page.goto('/settings/notifications');
    await page.waitForLoadState('networkidle');
    await expect(enable(page)).toBeVisible();
    await expect(tabHelp(page)).toHaveCount(0);
    await expect(versionHelp(page)).toHaveCount(0);
  });
});

test('the Plants menu closes on Escape and on a tap outside, and returns focus', async ({ page }) => {
  await logIn(page, 'synthetic-browser-owner');
  await page.goto('/plants');
  await page.waitForLoadState('networkidle');
  const menu = page.getByLabel('More options', { exact: true });
  const graveyard = page.getByRole('link', { name: 'Graveyard', exact: true });
  await expect(graveyard).toHaveCount(0);
  await menu.click();
  await expect(graveyard).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(graveyard).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await expect(graveyard).toBeVisible();
  // The tap lands on the tab bar. It closes the menu and opens nothing.
  const journal = (await page.getByRole('link', { name: 'Journal', exact: true }).boundingBox())!;
  await page.mouse.click(journal.x + journal.width / 2, journal.y + journal.height / 2);
  await expect(graveyard).toHaveCount(0);
  await expect(menu).toBeFocused();
  await expect(page).toHaveURL('/plants');
  await menu.click();
  await graveyard.click();
  await expect(page.getByRole('heading', { name: 'Graveyard', exact: true })).toBeVisible();
});

test('adds a plant, then Done and Undo', async ({ page }) => {
  await logIn(page, 'synthetic-browser-owner');
  const siteName = await addSite(page);
  const nickname = 'iPhone sprout ' + randomUUID();
  await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Plants', exact: true }).click();
  // An empty Today has Add plant twice, so wait until Plants is open.
  await expect(page).toHaveURL('/plants');
  await page.getByRole('link', { name: 'Add plant', exact: true }).click();
  await page.getByLabel('Species name', { exact: true }).fill('Testoria neblosa');
  await page.getByRole('button', { name: 'Search species', exact: true }).click();
  await page.getByRole('button', { name: 'Choose Testoria nebulosa', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm Testoria nebulosa', exact: true }).click();
  await page.getByLabel('Nickname', { exact: true }).fill(nickname);
  await page.getByLabel('Site', { exact: true }).selectOption({ label: siteName });
  await page.getByRole('button', { name: 'Save plant', exact: true }).click();
  await expect(page.getByRole('heading', { name: nickname, exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Plants', exact: true }).click();
  await expect(page.getByRole('article').filter({ hasText: nickname })).toContainText(siteName);

  await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Today', exact: true }).click();
  const row = page.locator('article[data-task-type="water"]').filter({ has: page.getByRole('link', { name: nickname, exact: true }) });
  await expect(row).toContainText('Due today');
  await row.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(row.getByRole('status')).toContainText('Done');
  await row.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row).toContainText('Due today');
  await expect(row.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
});

test('adds a photo update, and its menu closes on a tap outside and on Escape', async ({ page }) => {
  await logIn(page, 'synthetic-browser-owner');
  const siteName = await addSite(page);
  const nickname = 'iPhone ivy ' + randomUUID();
  await addPlantForSite(page.request, siteName, nickname);
  const plants = await (await page.request.get('/api/plants')).json();
  await page.goto('/plants/' + plants.find((item: { display_name: string }) => item.display_name === nickname).id);
  await page.waitForLoadState('networkidle');
  const takenOn = page.getByLabel('Taken on', { exact: true });
  const today = await takenOn.inputValue();
  expect(today).toMatch(/^\d{4}-\d\d-\d\d$/);
  const buffer = await sharp({ create: { width: 480, height: 640, channels: 3, background: '#a05070' } }).jpeg().toBuffer();
  await page.getByLabel('Choose photo', { exact: true }).setInputFiles({ name: 'synthetic.jpg', mimeType: 'image/jpeg', buffer });
  const preview = page.getByRole('img', { name: 'Chosen plant update', exact: true });
  await expect.poll(() => preview.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.getByLabel('Note', { exact: true }).fill('Test iPhone photo');
  await page.getByRole('button', { name: 'Add photo update', exact: true }).tap();
  await expect(page.getByText('Photo update added.', { exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(takenOn).toHaveValue(today);

  await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Journal', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Journal', exact: true, level: 1 })).toBeVisible();
  const card = page.getByRole('article').filter({ hasText: nickname });
  const actions = card.getByRole('button', { name: /^Actions for / });
  const remove = card.getByRole('button', { name: 'Delete photo update', exact: true });
  await actions.tap();
  await expect(remove).toBeVisible();
  await page.touchscreen.tap(4, 300);
  await expect(remove).toHaveCount(0);
  await expect(actions).toBeFocused();
  await actions.tap();
  await expect(remove).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(remove).toHaveCount(0);
  await expect(actions).toBeFocused();
  await actions.tap();
  page.once('dialog', dialog => dialog.accept());
  await remove.tap();
  await expect(card).toHaveCount(0);
});

test('main pages do not scroll sideways', async ({ page }) => {
  test.slow(); // Loads 13 pages.
  await logIn(page, 'synthetic-browser-owner');
  const siteName = await addSite(page);
  const nickname = 'iPhone fern ' + randomUUID();
  await addPlantForSite(page.request, siteName, nickname);
  const plants = await (await page.request.get('/api/plants')).json();
  const plant = '/plants/' + plants.find((item: { display_name: string }) => item.display_name === nickname).id;
  for (const path of ['/', '/upcoming', '/plants', '/plants/new', plant, plant + '/settings', '/sites', '/sites/new', '/journal', '/members', '/import', '/settings', '/settings/notifications']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
  }
});
