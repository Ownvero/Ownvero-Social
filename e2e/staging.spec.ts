import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Needs an empty server configured like render.staging.yaml. The tests follow on from each other.
test.skip(!process.env.STAGING_URL, 'STAGING_URL is not set');
test.describe.configure({ mode: 'serial' });
const base = process.env.STAGING_URL!;

/** Anything the page policy blocked, or that failed on the page. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy|Refused|violates/i.test(m.text())) problems.push(m.text());
  });
  return problems;
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('setting up, practising and inviting on a staging server', async ({ page, browser }) => {
  const problems = watch(page);
  const front = await page.goto(base);
  expect(front!.headers()['x-robots-tag']).toContain('noindex');
  await expect(page.getByText('Staging: a test copy')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create an account' })).toHaveCount(0);

  // Without the code nobody becomes the first admin.
  await page.goto(`${base}/login`);
  await expect(page.getByRole('heading', { name: 'Set up this server' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/setup.png` });
  await page.getByLabel('Setup code').fill('not-the-right-code');
  await page.getByLabel('Full name').fill('Staging Owner');
  await page.getByLabel('Work email').fill('owner@example.test');
  await page.getByLabel('Password').fill('Password!2026');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('setup code is not right');
  await page.getByLabel('Setup code').fill(process.env.SETUP_CODE!);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'New Post' })).toBeVisible();

  // Every platform, Bluesky included, is a practice channel here.
  await page.goto(`${base}/channels`);
  await expect(page.getByRole('button', { name: 'Sandbox' })).toHaveCount(9);
  await expect(page.getByRole('button', { name: 'Connect Bluesky' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sandbox' }).last().click();
  await page.getByPlaceholder('@handle').fill('practice');
  await page.getByRole('button', { name: 'Connect sandbox' }).click();
  await expect(page.getByText('@practice').first()).toBeVisible();

  // The picture needs the session: it shows here and nowhere else.
  await page.getByRole('button', { name: 'Media', exact: true }).click();
  await page.locator('input[type=file]').first().setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png });
  const picture = page.getByRole('img', { name: 'dot.png' });
  await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
  await expect(page.getByRole('meter', { name: 'Storage used' })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/media.png` });
  const address = new URL((await picture.getAttribute('src'))!, base).toString();
  expect((await page.request.get(address)).status()).toBe(200);
  const stranger = await browser.newContext();
  expect((await stranger.request.get(address)).status()).toBe(404);

  await page.locator('input[type=file]').first().setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(6 * 1024 * 1024) });
  await expect(page.getByText('your team uses 1 MB of its 5 MB')).toBeVisible();

  // A stranger cannot sign up. The person with the link can.
  const guest = await stranger.newPage();
  const guestProblems = watch(guest);
  await guest.goto(`${base}/login?create`);
  await expect(guest.getByText('New accounts are by invitation')).toBeVisible();
  await expect(guest.getByLabel('Full name')).toHaveCount(0);
  const invite = await page.request.post(`${base}/api/v1/settings`, { data: { kind: 'invite', email: 'guest@example.test', role: 'EDITOR' } });
  await guest.goto((await invite.json()).inviteUrl);
  await guest.getByLabel('Full name').fill('Invited Guest');
  await guest.getByLabel('Password').fill('Password!2026');
  await guest.getByRole('button', { name: 'Create account and join' }).click();
  await expect(guest.getByRole('button', { name: 'New Post' })).toBeVisible();
  expect((await guest.request.get(address)).status()).toBe(200);
  expect([...problems, ...guestProblems]).toEqual([]);
});

test('an injected script does not run, and every page works under the policy', async ({ page }) => {
  const problems = watch(page);
  for (const path of ['/', '/login', '/privacy', '/terms', '/data-deletion']) {
    const res = await page.goto(base + path);
    expect(res!.headers()['content-security-policy']).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
    await page.waitForLoadState('networkidle');
  }
  expect(problems).toEqual([]);
  const ran = await page.evaluate(async () => {
    const holder = document.createElement('div');
    holder.innerHTML = '<img src="x" onerror="window.__injected = true">';
    document.body.append(holder);
    await new Promise((r) => setTimeout(r, 300));
    return (window as unknown as { __injected?: boolean }).__injected ?? false;
  });
  expect(ran).toBe(false);
});
