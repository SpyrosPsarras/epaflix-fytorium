import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { fixturePlant } from '../plant-fixture';
import { logIn } from './helpers/login';

type Look = { wall: string; table: string; pot: string; leaf: string; vein: string; leaves: number; spread: number; width: number; height: number };
const plants: (Look & { name: string; site: string; late: boolean; note: string; health: string })[] = [
  { name: 'Window monstera', site: 'Living room', late: true, note: 'Test note. A new leaf opened this week.', health: 'very_good',
    wall: '#f1dcc2', table: '#9a6b43', pot: '#c8603a', leaf: '#2f7d3b', vein: '#8cc48a', leaves: 7, spread: 170, width: 150, height: 430 },
  { name: 'Tall snake plant', site: 'Living room', late: true, note: '', health: 'good',
    wall: '#bcd6e6', table: '#e8e4da', pot: '#f7f5ef', leaf: '#5d8a4a', vein: '#d9d77c', leaves: 7, spread: 46, width: 48, height: 560 },
  { name: 'Pink calathea', site: 'Bedroom', late: false, note: 'Test note. Moved away from the radiator.', health: 'fair',
    wall: '#4b3f5c', table: '#2e2638', pot: '#e3b23c', leaf: '#b8467a', vein: '#f5b7cf', leaves: 9, spread: 190, width: 95, height: 360 },
  { name: 'The very long named lemon tree beside the balcony door', site: 'South-facing balcony with the herb boxes', late: false, note: '', health: '',
    wall: '#f6d65b', table: '#5f7f86', pot: '#2f5d73', leaf: '#8fbf3f', vein: '#3f6a2a', leaves: 13, spread: 230, width: 55, height: 320 },
];
// A drawn pot plant, so each synthetic plant is easy to tell apart in the screenshots.
function drawPhoto(look: Look) {
  const { width: w, height: h } = look;
  const leaves = Array.from({ length: look.leaves }, (_, index) => `<g transform="translate(600 660) rotate(${look.spread * (index / (look.leaves - 1) - .5)})">
    <path d="M0 0C${-w} ${-h * .35} ${-w} ${-h * .75} 0 ${-h}C${w} ${-h * .75} ${w} ${-h * .35} 0 0Z" fill="${look.leaf}" stroke="${look.wall}" stroke-width="5"/>
    <path d="M0 0V${-h * .9}" stroke="${look.vein}" stroke-width="7"/></g>`).join('');
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1000"><rect width="1200" height="1000" fill="${look.wall}"/>
    <rect y="850" width="1200" height="150" fill="${look.table}"/>${leaves}
    <path d="M450 670H750L715 910H485Z" fill="${look.pot}"/><rect x="430" y="640" width="340" height="56" rx="12" fill="${look.pot}" stroke="${look.table}" stroke-width="4"/></svg>`)).jpeg({ quality: 90 }).toBuffer();
}

// Its own household, so plants from other tests stay out of the screenshots. Returns the first plant's page.
async function addHousehold(page: Page) {
  const clock = (data: object) => page.request.post('/__test/clock', { data });
  const ids: string[] = [];
  try {
    expect((await clock({ action: 'set', at: new Date(Date.now() - 3 * 86400000).toISOString() })).ok()).toBe(true);
    await logIn(page, 'synthetic-look-owner-' + randomUUID(), { name: 'Test owner' });
    const sites: Record<string, string> = {};
    for (const name of new Set(plants.map(plant => plant.site))) {
      const site = await page.request.post('/api/sites', { data: { name, location: 'indoor', light: 'part_sun', humidity: 'normal', grow_light: false, draft: false } });
      expect(site.status()).toBe(201);
      sites[name] = (await site.json()).id;
    }
    for (const late of [true, false]) {
      // Plants added three days ago have late tasks now.
      if (!late) expect((await clock({ action: 'reset' })).ok()).toBe(true);
      const search = await (await page.request.get('/api/species/search?q=Testoria%20lucida')).json();
      for (const plant of plants.filter(item => item.late === late)) {
        const added = await page.request.post('/api/plants', { data: { ...fixturePlant, site_id: sites[plant.site], nickname: plant.name, search_id: search.search_id, gbif_key: 910001 } });
        expect(added.status()).toBe(201);
        ids.push((await added.json()).id);
        const photo = await page.request.post('/api/plants/' + ids.at(-1) + '/photos', { headers: { origin: new URL(page.url()).origin }, multipart: {
          photo: { name: 'synthetic.jpg', mimeType: 'image/jpeg', buffer: await drawPhoto(plant) }, note: plant.note, health: plant.health, taken_on: '2026-10-' + (10 + ids.length),
        } });
        expect(photo.status()).toBe(201);
      }
    }
    // One finished task, so the screenshots also show a completed row.
    expect((await page.request.post('/api/plants/' + ids[2] + '/tasks/water/complete', { data: { request_id: randomUUID() } })).ok()).toBe(true);
  } finally { expect((await clock({ action: 'reset' })).ok()).toBe(true); }
  const tasks = await (await page.request.get('/api/tasks')).json();
  expect(JSON.stringify(tasks)).toContain('"lateDays":3');
  return { plant: '/plants/' + ids[0], plantId: ids[0] };
}

test('each role gets its tabs with the current one marked, and bar controls of at least 48 px', async ({ page, browser }, testInfo) => {
  test.slow(); // Three logins and 18 pages.
  const { plant, plantId } = await addHousehold(page);
  const check = async (target: Page, tabs: string[], visits: [string, string][]) => {
    await target.setViewportSize({ width: 360, height: 800 });
    for (const [path, tab] of visits) {
      await target.goto(path);
      const bar = target.getByRole('navigation', { name: 'Main', exact: true });
      await expect(bar.getByRole('link')).toHaveText(tabs);
      await expect(bar.getByRole('link', { name: tab, exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(bar.locator('[aria-current]')).toHaveCount(1);
      const sizes = await target.locator('nav[aria-label="Main"] :is(a, button), header:has(h1) :is(a, button, summary)').evaluateAll(controls => controls.map(control => {
        const { width, height } = control.getBoundingClientRect();
        return { name: control.getAttribute('aria-label') ?? control.textContent, width, height };
      }).filter(({ width }) => width > 0));
      expect(sizes.length).toBeGreaterThanOrEqual(tabs.length);
      expect(sizes.filter(({ width, height }) => width < 48 || height < 48), path).toEqual([]);
    }
  };
  const all: [string, string][] = [['/', 'Today'], ['/upcoming', 'Today'], ['/plants', 'Plants'], [plant, 'Plants'], [plant + '/updates', 'Plants'], ['/journal', 'Journal'], ['/more', 'More']];
  await check(page, ['Today', 'Plants', 'Journal', 'More'], all);
  for (const role of ['family', 'sitter']) {
    const invite = await page.request.post('/api/household/invites', { data: { role, plant_ids: role === 'sitter' ? [plantId] : [] } });
    expect(invite.status()).toBe(201);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: 'http://app:3000' });
    try {
      const member = await context.newPage();
      await member.goto((await invite.json()).link);
      await member.getByPlaceholder('Enter any user/subject').fill('synthetic-look-' + role + '-' + randomUUID());
      await member.locator('textarea[name=claims]').fill(JSON.stringify({ name: 'Test ' + role }));
      await member.getByRole('button', { name: 'Sign-in', exact: true }).click();
      await expect(member.getByRole('navigation', { name: 'Main', exact: true })).toBeVisible();
      if (role === 'family') await check(member, ['Today', 'Plants', 'Journal', 'More'], all);
      else await check(member, ['Today', 'More'], [['/', 'Today'], ['/upcoming', 'Today'], [plant, 'Today'], ['/more', 'More']]);
    } finally { await context.close(); }
  }
});

test('the main pages fit a 360 px phone in light and dark', async ({ page }, testInfo) => {
  test.slow(); // Loads 14 pages with photos.
  const { plant } = await addHousehold(page);
  await page.setViewportSize({ width: 360, height: 800 });
  const backgrounds: string[] = [];
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const [name, path] of [['today', '/'], ['upcoming', '/upcoming'], ['plants', '/plants'], ['plant', plant], ['plant-photos', plant + '/updates'], ['journal', '/journal'], ['more', '/more']]) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      // Photos further down load lazily, and a broken one must not pass unseen.
      const broken = await page.evaluate(async () => {
        const images = [...document.images];
        for (const image of images) image.loading = 'eager';
        await Promise.all(images.map(image => image.decode().catch(() => {})));
        return images.filter(image => !image.naturalWidth).map(image => image.src);
      });
      expect(broken, path).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path + ' ' + colorScheme).toBe(true);
      if (name === 'journal') backgrounds.push(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
      if (process.env.PLAYWRIGHT_KEEP_ARTIFACTS === '1') {
        await page.screenshot({ path: testInfo.outputPath(name + '-' + colorScheme + '.png') });
        // A window as tall as the page keeps the tab bar at the bottom of the full image.
        await page.setViewportSize({ width: 360, height: await page.evaluate(() => document.documentElement.scrollHeight) });
        await page.screenshot({ path: testInfo.outputPath(name + '-' + colorScheme + '-full.png') });
        await page.setViewportSize({ width: 360, height: 800 });
      }
    }
  }
  if (process.env.PLAYWRIGHT_KEEP_ARTIFACTS === '1') {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto('/journal');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: testInfo.outputPath('journal-wide-dark.png') });
  }
  expect(backgrounds[0]).not.toBe(backgrounds[1]);
});
