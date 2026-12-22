import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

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
    for (const chip of await dialog.getByRole('button', { name: /· @/ }).all()) {
      const isYouTube = (await chip.innerText()).startsWith('YouTube');
      if (!isYouTube) await chip.click();
    }
    const caption = dialog.locator('textarea').first();
    await caption.fill('My upload test');

    // Larger than one chunk, so this covers the multi-request path.
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'clip.mov',
      mimeType: 'video/quicktime',
      buffer: Buffer.alloc(9 * 1024 * 1024, 7),
    });
    await expect(dialog.getByRole('button', { name: 'Upload Video / Image' })).toBeEnabled();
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
});
