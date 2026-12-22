import http from 'node:http';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
};
const unique = () => `${Date.now()}@mate.test`;

test('a teammate can be invited, join through the link, and be removed', async ({ page, browser }) => {
  const email = unique();
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /team/i }).click();
  await page.getByLabel('Teammate email').fill(email);
  await page.getByRole('button', { name: 'Create invite' }).click();
  await expect(page.getByText('No email was sent.')).toBeVisible();
  await expect(page.getByText('Waiting to join')).toBeVisible();
  await shot(page, 'team-invite');
  const url = await page.locator('code', { hasText: 'invite=' }).innerText();

  const other = await browser.newContext();
  const mate = await other.newPage();
  await mate.goto(url);
  await expect(mate.getByRole('heading', { name: 'Join Ownvero Creator HQ' })).toBeVisible();
  await expect(mate.getByLabel('Work email')).toHaveValue(email);
  await mate.getByLabel('Full name').fill('New Mate');
  await mate.getByLabel('Password').fill('Password!2026');
  await expectAccessible(mate);
  await shot(mate, 'invite-join');
  await mate.getByRole('button', { name: 'Create account and join' }).click();
  await expect(mate.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  await expect(mate.getByLabel('Active workspace')).toContainText('Ownvero Creator HQ');
  await mate.getByRole('button', { name: 'Settings', exact: true }).click();
  await mate.getByRole('button', { name: /team/i }).click();
  await expect(mate.getByText('Only owners and admins can invite')).toBeVisible();

  // The link is spent.
  await mate.goto(url);
  await expect(mate.getByRole('alert').filter({ hasText: 'already used' })).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /team/i }).click();
  page.on('dialog', (d) => d.accept());
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole('button', { name: 'Remove New Mate' }).click();
  await expect(page.getByText(email)).toBeHidden();
  await other.close();
});

test('forgot password explains itself while email is switched off', async ({ page }) => {
  test.skip(Boolean(process.env.MAIL_PORT));
  await page.goto('/login');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Work email').fill('a@b.test');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'not set up' })).toBeVisible();
});

// Needs a server started with EMAIL_API_URL=http://127.0.0.1:$MAIL_PORT, RESEND_API_KEY and EMAIL_FROM set.
test('an address is confirmed by email and a forgotten password can be replaced', async ({ page }) => {
  test.skip(!process.env.MAIL_PORT);
  const inbox: string[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      inbox.push(JSON.parse(body).text);
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(Number(process.env.MAIL_PORT), '127.0.0.1', r));
  const nextLink = async (count: number) => {
    await expect.poll(() => inbox.length).toBe(count);
    return inbox[count - 1]!.match(/https?:\S+/)![0];
  };
  try {
    const email = unique();
    await page.goto('/login');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByLabel('Full name').fill('Mail Person');
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Password').fill('Password!2026');
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(page.getByRole('status')).toContainText(`We sent a link to ${email}`);
    await shot(page, 'check-email');

    await page.goto(await nextLink(1));
    await expect(page.getByRole('status')).toContainText('finish confirming');
    expect(page.url()).not.toContain('verify');
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Password').fill('Password!2026');
    await page.getByRole('button', { name: 'Sign in to workspace' }).click();
    await expect(page.getByText(email)).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await page.getByLabel('Work email').fill(email);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('status')).toContainText('reset link is on its way');
    await page.goto(await nextLink(2));
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await shot(page, 'reset');
    await page.getByLabel('New password').fill('Brand-new!2026');
    await page.getByRole('button', { name: 'Save new password' }).click();
    await expect(page.getByText(email)).toBeVisible();
  } finally {
    server.close();
  }
});
