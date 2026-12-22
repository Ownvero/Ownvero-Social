import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** Leaves exactly one channel ticked in the open composer. */
async function selectOnly(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: 'Create and schedule post' });
  for (const chip of await dialog.getByRole('button', { name: /· @/ }).all()) {
    const label = (await chip.innerText()).trim();
    const ticked = (await chip.locator('svg').count()) > 1;
    if (ticked !== label.startsWith(`${name} ·`)) await chip.click();
  }
}

test.describe('Ownvero Social Publishing Studio E2E', () => {
  test('verifies every screen, composer upload button, studio repurposing, publishing, compliance pages, and WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
    await expect(page.getByText('Instagram Standalone Login Launch')).toBeVisible();

    // Channels tab
    await page.getByRole('button', { name: /^Channels/ }).click();
    await expect(page.getByRole('heading', { name: 'Channels' })).toBeVisible();
    await expect(page.getByText('Instagram (Direct Login)')).toBeVisible();

    // Studio tab -> fill brief -> generate -> open in Composer -> verify direct upload button -> publish
    await page.getByRole('button', { name: 'Studio', exact: true }).click();
    await page
      .getByLabel('Brief or script')
      .fill('Launching our new multi-channel creator calendar with 1-click OAuth publishing.');
    await page.getByRole('button', { name: 'Generate drafts' }).click();
    await expect(page.getByRole('heading', { name: 'Hooks' })).toBeVisible();

    await page.getByRole('button', { name: 'Open in Composer' }).click();
    await expect(page.getByRole('dialog', { name: 'Create and schedule post' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Upload Video / Image' })).toBeVisible();
    await selectOnly(page, 'X');
    await page.getByRole('button', { name: 'Publish Now' }).click();
    await expect(page.getByRole('dialog', { name: 'Create and schedule post' })).toBeHidden();

    // Analytics, Automation, Media, Settings tabs
    await page.getByRole('button', { name: 'Analytics', exact: true }).click();
    await expect(page.getByText('Total Followers')).toBeVisible();

    await page.getByRole('button', { name: /^Automation/ }).click();
    await expect(page.getByText(/Approval queue/)).toBeVisible();

    await page.getByRole('button', { name: 'Media', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Upload files' })).toBeVisible();

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByText('/api/v1/oauth/instagram-standalone/callback')).toBeVisible();

    // Compliance pages
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { name: 'Privacy Policy' })).toBeVisible();
    await page.goto('/data-deletion');
    await expect(page.getByRole('heading', { name: 'User Data Deletion Instructions' })).toBeVisible();

    // WCAG 2.2 AA accessibility check on primary dashboard
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    const criticalViolations = axeResults.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(criticalViolations).toEqual([]);
  });

  test('uploading a video keeps the draft, and it can then be published to YouTube', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'New Post' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create and schedule post' });
    await selectOnly(page, 'YouTube');
    const caption = dialog.locator('textarea').first();
    await caption.fill('My upload test');

    // Larger than one chunk, so this covers the multi-request path.
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'clip.mov',
      mimeType: 'video/quicktime',
      buffer: Buffer.alloc(9 * 1024 * 1024, 7),
    });
    await expect(dialog.getByRole('button', { name: 'Upload video' })).toBeEnabled();
    await page.waitForLoadState('networkidle');
    await expect(caption).toHaveValue('My upload test');
    await expect(dialog.locator('video').first()).toBeAttached();

    const [request] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith('/api/v1/posts') && r.method() === 'POST'),
      dialog.getByRole('button', { name: 'Publish Now' }).click(),
    ]);
    expect(request.postDataJSON().variants).toHaveLength(1);
    expect(request.postDataJSON().variants[0].items[0].mediaIds).toHaveLength(1);
    await expect(page.getByRole('status').filter({ hasText: 'Published.' })).toBeVisible();
  });

  test('the composer shows only what each platform and format supports', async ({ page }) => {
    const shot = (name: string) =>
      process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve();
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto('/');
    await page.getByRole('button', { name: 'New Post' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create and schedule post' });
    await shot('all');
    const firstComment = dialog.getByLabel('First comment');

    await selectOnly(page, 'YouTube');
    await dialog.getByRole('button', { name: 'Video', exact: true }).click();
    await expect(dialog.getByLabel('Tags')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Upload thumbnail' })).toBeVisible();
    await expect(firstComment).toBeHidden();
    await dialog.getByLabel('Title').fill('My film');
    await dialog.getByLabel('Tags').fill('one, two words, ');
    await dialog.getByLabel('Visibility').selectOption('private');
    await dialog.getByLabel('Description').fill('About the film');
    await shot('youtube');

    // Adding a second channel keeps the text and opens the new channel's own form.
    await dialog.getByRole('button', { name: /^IG Meta · @|^Instagram · @/ }).first().click();
    await expect(dialog.getByLabel('Caption')).toHaveValue('About the film');
    await expect(dialog.getByLabel('Tags')).toBeHidden();
    await dialog.getByRole('button', { name: 'Reel', exact: true }).click();
    await expect(dialog.getByLabel(/^Trial reel/)).toBeVisible();
    await shot('reel');
    await dialog.getByRole('button', { name: 'Story', exact: true }).click();
    await expect(dialog.getByLabel('Caption')).toBeHidden();
    await expect(firstComment).toBeHidden();
    await expect(dialog.getByRole('button', { name: 'Thread', exact: true })).toBeHidden();
    await shot('story');

    const results = await new AxeBuilder({ page }).include('[role=dialog]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

    await selectOnly(page, 'TikTok');
    await expect(dialog.getByText(/goes to your TikTok inbox/)).toBeVisible();
    await expect(dialog.locator('textarea')).toHaveCount(0);
    await shot('tiktok');

    await selectOnly(page, 'YouTube');
    await expect(dialog.getByLabel('Tags')).toHaveValue('one, two words');
    await expect(dialog.getByLabel('Visibility')).toHaveValue('private');
    await dialog.getByRole('button', { name: 'Save Draft' }).click();
    await expect(dialog).toBeHidden();
    const { posts } = await (await page.request.get('/api/v1/posts')).json();
    const draft = posts.find((p: { title: string }) => p.title === 'My film');
    expect(draft.variants[0].settings).toMatchObject({ title: 'My film', tags: ['one', 'two words'], privacyStatus: 'private' });
  });
});
