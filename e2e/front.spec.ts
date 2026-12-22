import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Needs a server with DEMO_MODE=false, because the demo signs everyone in.
test.skip(!process.env.FRONT_URL, 'FRONT_URL is not set');
const base = process.env.FRONT_URL!;

for (const [name, width] of [['wide', 1440], ['phone', 375]] as const) {
  test(`visitors see the front page (${name})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('One calendar for every place you post.');
    await expect(page).toHaveTitle(/one calendar/);
    // Only platforms the public can really connect may be shown as available.
    const platforms = page.getByRole('region', { name: /Bluesky today/ }).getByRole('listitem');
    await expect(platforms).toHaveCount(8);
    await expect(platforms.filter({ hasText: 'Available now' })).toHaveText(/^Bluesky/);
    await expect(platforms.filter({ hasText: 'Coming soon' })).toHaveCount(7);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const image of await page.locator('main img, div img').all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(20);
    }
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/front-${name}.png`, fullPage: true });
  });
}

test('from the front page to an account, and back after signing out', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('link', { name: 'Create an account' }).first().click();
  await page.getByLabel('Full name').fill('New Person');
  await page.getByLabel('Work email').fill(`front-${Date.now()}@example.test`);
  await page.getByLabel('Password').fill('Password!2026');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'New Post' })).toBeVisible();
  await page.goto(`${base}/channels`);
  const card = (link: string) => page.locator('div.rounded-xl', { has: page.getByRole('link', { name: link, exact: true }) });
  await expect(card('Connect YouTube')).toContainText('Testers only');
  await expect(page.locator('div.rounded-xl', { has: page.getByRole('button', { name: 'Connect Bluesky' }) })).toContainText('Ready');
  await expect(page.getByText(/only works\s+for accounts we have added/)).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/channels.png`, fullPage: true });
  await page.goto(base);
  await expect(page.getByRole('button', { name: 'New Post' })).toBeVisible();
  await page.request.delete(`${base}/api/v1/auth/session`);
  await page.goto(`${base}/login`);
  await page.getByRole('link', { name: /Ownvero Social/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('One calendar for every place you post.');
});
