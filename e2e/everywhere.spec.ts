import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
  'base64'
);
const shots = process.env.SHOTS;

test('photos go to text platforms, many posts come from a spreadsheet, and pictures show in the calendar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const id = Date.now();
  const name = `bulk-${id}.png`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Media', exact: true }).click();
  await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText(name).first()).toBeVisible();

  // A photo on X, which used to be text only.
  await page.getByRole('button', { name: 'New Post' }).click();
  const composer = page.getByRole('dialog', { name: 'Create and schedule post' });
  for (const chip of await composer.getByRole('button', { name: /· @/ }).all()) {
    const label = (await chip.innerText()).trim();
    const ticked = (await chip.locator('svg').count()) > 1;
    if (ticked !== label.startsWith('X ·')) await chip.click();
  }
  await composer.getByRole('textbox').first().fill('A photo on X');
  await composer.locator('input[type=file]').first().setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: PNG });
  await expect(composer.getByRole('img', { name: 'Post preview media' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/ev-composer.png` });
  await composer.getByRole('button', { name: 'Publish Now' }).click();
  await expect(composer).toBeHidden();

  // The spreadsheet: first with mistakes, then corrected.
  await page.getByRole('button', { name: 'Calendar', exact: true }).click();
  await page.getByRole('button', { name: 'Schedule many' }).click();
  const bulk = page.getByRole('dialog', { name: 'Schedule from a spreadsheet' });
  await bulk.getByRole('button', { name: /^X ·/ }).click();
  await bulk.getByRole('button', { name: /^LinkedIn ·/ }).click();
  const file = (text: string) => ({ name: 'posts.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  const input = bulk.getByLabel('Spreadsheet file');
  const day = new Date(Date.now() + 2 * 86_400_000);
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  await input.setInputFiles(file(`date,time,text,media,title\n${date},10:00,Fine,,Bulk one ${id}\n2001-01-01,10:00,Old,missing.png,Bulk two ${id}`));
  await expect(bulk.getByText('This time has already passed.')).toBeVisible();
  await expect(bulk.getByText('"missing.png" is not in your Media library')).toBeVisible();
  await expect(bulk.getByRole('button', { name: /^Schedule 2 posts/ })).toBeDisabled();
  if (shots) await page.screenshot({ path: `${shots}/ev-bulk.png` });
  await input.setInputFiles(file(`date,time,text,media,title\n${date},10:00,"Hello, world",${name},Bulk one ${id}\n${date},11:00,Second,,Bulk two ${id}`));
  const results = await new AxeBuilder({ page }).include('[role=dialog]').analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);

  // One row is refused by the server: the other must not be sent twice when trying again.
  let sent = 0;
  await page.route('**/api/v1/posts', async (route) => {
    if (route.request().method() === 'POST' && ++sent === 2) return route.fulfill({ status: 500, json: { error: 'Busy' } });
    return route.continue();
  });
  await bulk.getByRole('button', { name: 'Schedule 2 posts' }).click();
  await expect(bulk.getByText('Busy')).toBeVisible();
  await bulk.getByRole('button', { name: 'Schedule 1 post', exact: true }).click();
  await expect(bulk).toBeHidden();
  expect(sent).toBe(3);

  if (day.getMonth() !== new Date().getMonth()) await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.getByRole('button', { name: `Bulk one ${id}` })).toHaveCount(1);
  await expect(page.getByRole('button', { name: `Bulk two ${id}` })).toHaveCount(1);
  const card = page.getByRole('button', { name: `Bulk one ${id}` });
  await expect(card.locator('img')).toBeVisible();
  await expect(card.getByRole('img', { name: 'LinkedIn' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/ev-calendar.png`, fullPage: true });
});

test('post numbers, and a clear warning when a post did not go out', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const base = { format: 'POST', items: [], settings: {}, username: 'me', external_url: 'https://example.com/p', published_at: new Date().toISOString() };
  await page.route('**/api/v1/analytics/posts*', (route) =>
    route.fulfill({
      json: {
        posts: [
          { ...base, id: '1', title: 'Quiet one', provider: 'youtube', views: 12, likes: 1, comments: 0, shares: null },
          { ...base, id: '2', title: 'Popular one', provider: 'instagram-unified', views: 48210, likes: 900, comments: 31, shares: 12 },
          { ...base, id: '3', title: 'On LinkedIn', provider: 'linkedin', views: null, likes: null, comments: null, shares: null },
        ],
      },
    })
  );
  await page.route('**/api/v1/posts', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    const post = body.posts.find((p: { status: string }) => p.status === 'PUBLISHED');
    Object.assign(post, { status: 'FAILED', scheduled_at: new Date(Date.now() - 3600_000).toISOString(), title: 'Did not go' });
    post.variants[0].last_error = 'The platform said no.';
    return route.fulfill({ response: res, json: body });
  });
  await page.goto('/');
  await expect(page.getByText('1 post from the last 7 days did not go out')).toBeVisible();
  await page.getByRole('button', { name: 'See why' }).click();
  await page.getByRole('heading', { name: 'Did not go' }).click();
  await expect(page.getByText('The platform said no.')).toBeVisible();
  await page.getByRole('button', { name: 'Close post details' }).click();

  await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  const table = page.getByRole('region', { name: 'Post performance' });
  await expect(table.getByText('LinkedIn does not share these')).toBeVisible();
  await expect(table.locator('tbody tr').first()).toContainText('Quiet one');
  await table.getByLabel('Sort by').selectOption('views');
  await expect(table.locator('tbody tr').first()).toContainText('Popular one');
  await page.waitForTimeout(1500); // Let the chart and menu colours finish changing.
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  if (shots) await page.screenshot({ path: `${shots}/ev-analytics.png`, fullPage: true });
});

test('a suggested time fills in the schedule', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New Post' }).click();
  const composer = page.getByRole('dialog', { name: 'Create and schedule post' });
  const times = composer.getByRole('group', { name: 'Best times' });
  await expect(times.getByRole('button')).toHaveCount(3);
  await expect(times).toContainText('General advice');
  await times.getByRole('button').nth(1).click();
  await expect(times.getByRole('button').nth(1)).toHaveAttribute('aria-pressed', 'true');
  const value = await composer.getByLabel('Schedule', { exact: true }).inputValue();
  expect(new Date(value).getTime()).toBeGreaterThan(Date.now());
  expect(value).toMatch(/:00$/);
});
