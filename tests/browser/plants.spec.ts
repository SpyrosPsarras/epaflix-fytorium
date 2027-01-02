import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { logIn } from './helpers/login';
import { addPlantForSite } from './helpers/plants';

test('long reference-photo credit stays visible without clipping on a phone', async ({ page }) => {
  const creator = 'Synthetic photographer '.repeat(14).slice(0, 300);
  const creditText = `CC BY 4.0 · Photo: ${creator}`;
  await logIn(page, 'synthetic-browser-owner');
  await page.route('**/api/species/*/photo/credit', route => route.fulfill({ json: {
    common_name: null,
    photo: { creator, license: 'CC BY 4.0', source_url: 'https://example.org/observation' }
  } }));
  await page.goto('/plants/new');
  await page.getByLabel('Species name', { exact: true }).fill('Testoria neblosa');
  await page.getByRole('button', { name: 'Search species', exact: true }).click();
  await page.getByRole('button', { name: 'Choose Testoria nebulosa', exact: true }).click();
  const credit = page.getByRole('link', { name: creditText, exact: true });
  await credit.scrollIntoViewIfNeeded();
  await expect(credit).toBeVisible();
  await expect(credit).toHaveAttribute('title', creditText);
  expect(await credit.evaluate(element => {
    const caption = element.closest('figcaption')!;
    return element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth
      && caption.scrollHeight <= caption.clientHeight && caption.scrollWidth <= caption.clientWidth;
  })).toBe(true);
});

test('searches a typo, confirms, adds and edits a plant on a phone', async ({ page }, testInfo) => {
  const suffix = randomUUID();
  const siteName = 'Test plant room ' + suffix;
  const nickname = 'Test fuzzy sprout ' + suffix;
  const screenshot = async (name: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.PLAYWRIGHT_KEEP_ARTIFACTS === '1') await page.screenshot({ path: testInfo.outputPath(name), fullPage: true });
  };
  await logIn(page, 'synthetic-browser-owner');
  await page.goto('/sites/new');
  await page.getByLabel('Name', { exact: true }).fill(siteName);
  await page.getByRole('button', { name: 'Save site', exact: true }).click();
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await page.getByRole('link', { name: 'Plants', exact: true }).click();
  await page.getByRole('link', { name: 'Add plant', exact: true }).click();
  let releaseCredit!: () => void;
  const creditHeld = new Promise<void>(resolve => { releaseCredit = resolve; });
  await page.route('**/api/species/*/photo/credit', async route => {
    await creditHeld;
    await route.continue();
  });
  await page.getByLabel('Species name', { exact: true }).fill('Testoria neblosa');
  await page.getByRole('button', { name: 'Search species', exact: true }).click();
  await expect(page.getByText('Testoria alternativa Inventor', { exact: true })).toBeVisible();
  await screenshot('plants-candidates.png');
  await page.getByRole('button', { name: 'Choose Testoria nebulosa', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save plant', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Confirm species', exact: true })).toBeVisible();
  const confirm = page.getByRole('button', { name: 'Confirm Testoria nebulosa', exact: true });
  await confirm.scrollIntoViewIfNeeded();
  const beforeCredit = await confirm.boundingBox();
  expect(beforeCredit).not.toBeNull();
  releaseCredit();
  await expect(page.getByRole('link', { name: 'CC BY 4.0 · Photo: Synthetic photographer', exact: true })).toBeVisible();
  await expect.poll(() => page.getByRole('img', { name: 'Reference photo of Testoria nebulosa', exact: true })
    .evaluate(element => element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0)).toBe(true);
  expect(await confirm.boundingBox()).toEqual(beforeCredit);
  await page.unrouteAll({ behavior: 'wait' });
  await screenshot('plants-confirm.png');
  await confirm.click();
  await page.getByLabel('Nickname', { exact: true }).fill(nickname);
  await page.getByLabel('Cultivar', { exact: true }).fill('Test silver');
  await page.getByLabel('Birthday', { exact: true }).fill('2020-05-06');
  await page.getByLabel('Site', { exact: true }).selectOption({ label: siteName });
  await page.getByLabel('Pot type', { exact: true }).selectOption('terracotta');
  await page.getByLabel('Pot size in cm', { exact: true }).fill('18');
  await page.getByLabel('Drainage', { exact: true }).check();
  await page.getByLabel('Soil type', { exact: true }).selectOption('aroid');
  await page.getByLabel('Plant size', { exact: true }).selectOption('medium');
  await page.getByLabel('Growth stage', { exact: true }).selectOption('young');
  await page.getByLabel('Window distance in cm', { exact: true }).fill('70');
  await page.getByLabel('Grow light', { exact: true }).check();
  await page.getByLabel('Near AC', { exact: true }).check();
  await page.getByLabel('Near heater', { exact: true }).check();
  await page.getByLabel('Fertilizer type', { exact: true }).selectOption('sticks');
  await screenshot('plants-add.png');
  await page.getByRole('button', { name: 'Save plant', exact: true }).click();
  await expect(page.getByRole('heading', { name: nickname, exact: true })).toBeVisible();
  await expect(page.getByText('Testoria nebulosa Inventor', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Pot and plant attributes', exact: true }).getByText('terracotta', { exact: true })).toBeVisible();
  await screenshot('plants-detail.png');
  const plantUrl = page.url();
  await page.getByRole('link', { name: 'Plants', exact: true }).click();
  await page.getByLabel('Search plants', { exact: true }).fill(nickname);
  const card = page.getByRole('article').filter({ hasText: nickname });
  await expect(card).toContainText(siteName);
  await expect(card.getByRole('img', { name: 'No plant photo yet' })).toBeVisible();
  await screenshot('plants-list.png');
  await page.getByLabel('Search plants', { exact: true }).fill('nebulosa');
  await expect(card).toBeVisible();
  await page.getByLabel('Search plants', { exact: true }).fill('no-such-name');
  await expect(card).toHaveCount(0);
  await page.goto(plantUrl);
  await page.getByRole('link', { name: siteName, exact: true }).click();
  await expect(page.getByRole('heading', { name: siteName, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: nickname, exact: true })).toBeVisible();
  await screenshot('plants-site.png');
  await page.getByRole('link', { name: nickname, exact: true }).click();
  await page.getByRole('link', { name: 'Plant settings', exact: true }).click();
  await expect(page.getByLabel('Pot size in cm', { exact: true })).toHaveValue('18');
  await page.getByLabel('Pot type', { exact: true }).selectOption('ceramic');
  await page.getByLabel('Window distance in cm', { exact: true }).fill('120');
  await page.getByLabel('Near heater', { exact: true }).uncheck();
  await screenshot('plants-settings.png');
  await page.getByRole('button', { name: 'Save plant', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Pot and plant attributes', exact: true }).getByText('ceramic', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Pot and plant attributes', exact: true }).getByText('120', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Plant settings', exact: true }).click();
  await expect(page.getByLabel('Pot type', { exact: true })).toHaveValue('ceramic');
  await expect(page.getByLabel('Near heater', { exact: true })).not.toBeChecked();
});

test('plants are a photo grid grouped by site and a plant opens with its large photo on a small phone', async ({ page }, testInfo) => {
  const suffix = randomUUID().slice(0, 8);
  const rooms = { balcony: 'Test balcony ' + suffix, kitchen: 'Test kitchen with a long name by the window ' + suffix };
  const names = { fern: 'Test fern ' + suffix, ivy: 'Test ivy ' + suffix, palm: 'Test palm with a very long name that needs three lines or more ' + suffix };
  const shots = async (name: string) => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (process.env.PLAYWRIGHT_KEEP_ARTIFACTS !== '1') continue;
      await page.screenshot({ path: testInfo.outputPath(`${name}-${colorScheme}.png`) });
      await page.screenshot({ path: testInfo.outputPath(`${name}-full-${colorScheme}.png`), fullPage: true });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  await page.setViewportSize({ width: 360, height: 800 });
  try {
    await page.request.post('/__test/clock', { data: { action: 'set', at: '2026-05-01T12:00:00Z' } });
    await logIn(page, 'synthetic-browser-owner');
    for (const name of [rooms.kitchen, rooms.balcony]) {
      expect((await page.request.post('/api/sites', { data: { name, location: 'indoor', light: 'part_sun', humidity: 'normal', grow_light: false, draft: false } })).status()).toBe(201);
    }
    await addPlantForSite(page.request, rooms.kitchen, names.palm);
    await addPlantForSite(page.request, rooms.kitchen, names.fern);
    await addPlantForSite(page.request, rooms.balcony, names.ivy);
    const plants = await (await page.request.get('/api/plants')).json();
    const idOf = (name: string) => plants.find((item: { nickname: string }) => item.nickname === name).id;
    const photo = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#508050' } })
      .composite([{ input: Buffer.from('<svg width="1200" height="900"><circle cx="600" cy="400" r="260" fill="#9ac070"/><rect x="480" y="620" width="240" height="240" fill="#b06040"/></svg>') }]).jpeg().toBuffer();
    const uploaded = await page.request.post('/api/plants/' + idOf(names.fern) + '/photos', {
      headers: { origin: new URL(page.url()).origin },
      multipart: { photo: { name: 'synthetic.jpg', mimeType: 'image/jpeg', buffer: photo }, note: '', health: '', taken_on: '2026-05-01' },
    });
    expect(uploaded.status()).toBe(201);
    await page.request.post('/__test/clock', { data: { action: 'set', at: '2026-05-04T12:00:00Z' } });
    // Late labels do not follow Today's location filter.
    expect((await page.request.put('/api/tasks/settings', { data: { sort: 'task', filter: 'outdoor', show_completed: false } })).status()).toBe(200);
    await page.goto('/plants');
    const search = page.getByLabel('Search plants', { exact: true });
    await search.fill(suffix);
    const tile = (name: string) => page.getByRole('article').filter({ has: page.getByRole('link', { name, exact: true }) });
    await expect(page.getByRole('article')).toHaveCount(3);

    // Sites by name, each heading a link to its site, and two tiles side by side.
    await expect(page.getByRole('heading', { level: 2 })).toHaveText([rooms.balcony, rooms.kitchen]);
    await expect(page.getByRole('link', { name: rooms.kitchen, exact: true })).toHaveAttribute('href', /^\/sites\//);
    await expect(tile(names.palm)).toContainText(rooms.kitchen);
    const [fern, palm] = [(await tile(names.fern).boundingBox())!, (await tile(names.palm).boundingBox())!];
    expect(palm.y).toBe(fern.y);
    expect(palm.x).toBeGreaterThanOrEqual(fern.x + fern.width);
    await expect.poll(() => tile(names.fern).getByRole('img', { name: 'Cover photo of ' + names.fern, exact: true })
      .evaluate(element => element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0)).toBe(true);
    await expect(tile(names.ivy).getByRole('img', { name: 'No plant photo yet', exact: true })).toHaveText('T');
    await expect(tile(names.ivy)).toContainText('3d late');
    await shots('look-plants');

    await search.fill('kitchen with a long name by the window ' + suffix);
    await expect(page.getByRole('article')).toHaveCount(2);
    await search.fill('no-such-' + suffix);
    await expect(page.getByText('No plant called "no-such-' + suffix + '"', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await search.fill(suffix);

    // An Escape right after the tap closes the menu, before the browser reports it as open.
    expect(await page.getByLabel('More options', { exact: true }).evaluate((summary: HTMLElement) => {
      const details = summary.parentElement as HTMLDetailsElement;
      summary.click();
      const opened = details.open;
      summary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return [opened, details.open];
    })).toEqual([true, false]);

    // The whole tile opens the plant, not only its name.
    await tile(names.fern).click({ position: { x: 20, y: 20 } });
    const title = page.getByRole('heading', { name: names.fern, exact: true, level: 1 });
    await expect(title).toBeVisible();
    const cover = page.getByRole('img', { name: 'Cover photo of ' + names.fern, exact: true });
    await expect.poll(() => cover.evaluate(element => element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0)).toBe(true);
    const box = (await cover.boundingBox())!;
    expect([box.x, box.width, box.height]).toEqual([0, 360, 270]);
    expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height);
    await expect(page.getByRole('link', { name: rooms.kitchen, exact: true })).toBeVisible();
    for (const name of ['Care history', 'Based on', 'Species and site', 'Pot and plant attributes', 'Photo updates']) {
      await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
    }
    await shots('look-plant');
    await page.getByLabel('More options', { exact: true }).click();
    await expect(page.getByRole('main').getByRole('link', { name: 'Journal', exact: true })).toHaveAttribute('href', '/journal');
    await shots('look-plant-menu');
    await page.getByRole('link', { name: 'Repot', exact: true }).click();
    await expect(page).toHaveURL(/\/repot$/);

    await page.goto('/plants/' + idOf(names.ivy));
    await expect(page.getByRole('img', { name: 'No plant photo yet', exact: true })).toHaveText('T');
    await shots('look-plant-initial');
    expect((await page.request.post('/api/plants/' + idOf(names.ivy) + '/graveyard')).ok()).toBe(true);
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.getByLabel('More options', { exact: true }).click();
    await expect(page.getByRole('link', { name: 'Repot', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('main').getByRole('link', { name: 'Journal', exact: true })).toHaveCount(0);
    await shots('look-graveyard-plant');
    await page.getByRole('link', { name: 'Back to Graveyard', exact: true }).click();
    await search.fill(suffix);
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(tile(names.ivy)).toContainText('In the graveyard since 2026-05-04');
    await shots('look-graveyard');
    await page.goto('/plants/' + idOf(names.palm));
    await page.getByRole('link', { name: rooms.kitchen, exact: true }).click();
    await expect(page.getByRole('heading', { name: rooms.kitchen, exact: true })).toHaveCount(1);
    await expect(page.getByRole('article')).toHaveCount(2);
    await shots('look-site');
  } finally {
    await page.request.put('/api/tasks/settings', { data: { sort: 'task', filter: 'all', show_completed: false } });
    await page.request.post('/__test/clock', { data: { action: 'reset' } });
  }
});
