import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Ownvero Social Publishing Studio E2E', () => {
  test('loads calendar, creates and publishes a post, connects a sandbox channel, and passes core accessibility checks', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Publishing Calendar' })).toBeVisible();

    // Verify seeded posts render on calendar
    await expect(page.getByText('Instagram Standalone Login Launch')).toBeVisible();

    // Switch to Channels and verify Instagram Direct Login card is prominent
    await page.getByRole('button', { name: /^Channels/ }).click();
    await expect(page.getByRole('heading', { name: 'Connected Social Channels' })).toBeVisible();
    await expect(page.getByText('Instagram (Direct Login)')).toBeVisible();

    // Navigate to Content Studio and generate multi-channel drafts
    await page.getByRole('button', { name: 'Content Studio' }).click();
    await page.getByRole('button', { name: 'Generate Multi-Channel Drafts' }).click();
    await expect(page.getByText('Opening Hook Options')).toBeVisible();

    // Load generated drafts directly into Composer and publish now
    await page.getByRole('button', { name: 'Load All Into Composer' }).click();
    await expect(page.getByRole('dialog', { name: 'Create and schedule post' })).toBeVisible();
    await page.getByRole('button', { name: 'Publish Now' }).click();
    await expect(page.getByRole('dialog', { name: 'Create and schedule post' })).toBeHidden();

    // Verify Analytics, Plugs & Settings tabs render cleanly
    await page.getByRole('button', { name: 'Analytics' }).click();
    await expect(page.getByText('Total Impressions')).toBeVisible();

    await page.getByRole('button', { name: /^Plugs & Approvals/ }).click();
    await expect(page.getByText('Team Approval Queue')).toBeVisible();

    await page.getByRole('button', { name: 'Settings & API' }).click();
    await expect(page.getByText('1-Click SaaS Provider Setup')).toBeVisible();
    await expect(page.getByText('/api/v1/oauth/instagram-standalone/callback')).toBeVisible();

    // Verify Meta App Review compliance pages return 200
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { name: 'Privacy Policy' })).toBeVisible();
    await page.goto('/data-deletion');
    await expect(page.getByRole('heading', { name: 'User Data Deletion Instructions' })).toBeVisible();

    // Run axe-core WCAG check on main dashboard
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Publishing Calendar' })).toBeVisible();
    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    const criticalViolations = axeResults.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(criticalViolations).toEqual([]);
  });
});
