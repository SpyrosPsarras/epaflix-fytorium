import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { fixturePlant } from '../../plant-fixture';

export async function addPlantForSite(request: APIRequestContext, siteName: string, nickname: string) {
  const sites = await (await request.get('/api/sites')).json();
  const site = sites.find((item: { name: string }) => item.name === siteName);
  expect(site).toBeDefined();
  const search = await request.get('/api/species/search?q=Testoria%20lucida');
  expect(search.status()).toBe(200);
  const result = await search.json();
  const added = await request.post('/api/plants', { data: { ...fixturePlant, site_id: site.id, nickname, search_id: result.search_id, gbif_key: 910001 } });
  expect(added.status()).toBe(201);
}

// A Care row of the plant page opens its dates, Skip and Repot on a tap.
export async function openCare(page: Page, task: string) {
  const region = page.getByRole('region', { name: task, exact: true });
  const name = region.getByRole('button', { name: task, exact: true });
  await expect(async () => {
    if (await name.getAttribute('aria-expanded') === 'false') await name.click();
    await expect(name).toHaveAttribute('aria-expanded', 'true', { timeout: 500 });
  }).toPass();
  return region;
}
// The tab bar has a Today link too.
export const taskLists = (page: Page) => page.getByRole('navigation', { name: 'Task lists', exact: true });
