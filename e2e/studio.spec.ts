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
    await expect(page.getByText('New likes').first()).toBeVisible();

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

  test('a story photo can be decorated, saved as a finished picture and edited again', async ({ page }) => {
    const shot = (name: string) =>
      process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: 'New Post' }).click();
    const composer = page.getByRole('dialog', { name: 'Create and schedule post' });
    await selectOnly(page, 'Instagram');
    await composer.getByRole('button', { name: 'Story', exact: true }).click();
    await expect(composer.getByRole('button', { name: 'Edit story' })).toBeHidden();

    // A square, plain blue photo, so every other colour in the result came from the editor.
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 600;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#2040c0';
      ctx.fillRect(0, 0, 600, 600);
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
    const image = { name: 'blue.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
    await composer.locator('input[type=file]').setInputFiles(image);
    await composer.getByRole('button', { name: 'Edit story' }).click();

    const editor = page.getByRole('dialog', { name: 'Edit story' });
    const stage = editor.getByTestId('story-stage');
    const box = async () => (await stage.boundingBox())!;
    const drag = async (from: [number, number], to: [number, number]) => {
      const b = await box();
      const at = ([x, y]: [number, number]) => [b.x + (x / 1080) * b.width, b.y + (y / 1920) * b.height] as const;
      await page.mouse.move(...at(from));
      await page.mouse.down();
      await page.mouse.move(...at(to), { steps: 6 });
      await page.mouse.up();
    };

    await editor.getByRole('button', { name: 'Add text' }).click();
    await expect(editor.getByLabel('Your text')).toBeFocused();
    await page.keyboard.type('NEW FILM');
    await editor.getByRole('button', { name: 'Red', exact: true }).click();
    await editor.getByRole('button', { name: 'Solid' }).click();
    await drag([540, 960], [540, 500]);
    await editor.getByRole('button', { name: 'Draw' }).click();
    await editor.getByRole('button', { name: 'Yellow', exact: true }).click();
    await drag([200, 1300], [880, 1300]);
    await editor.getByRole('button', { name: 'Stickers' }).click();
    await editor.getByRole('button', { name: 'Add 🔥' }).click();
    await editor.getByLabel('Size').fill('2');
    await editor.getByLabel('Sticker image').setInputFiles(image);
    await expect(editor.getByRole('button', { name: 'Image 3' })).toBeVisible();
    await editor.getByRole('button', { name: 'Image 3' }).press('Delete');
    await expect(editor.getByRole('button', { name: 'Image 3' })).toBeHidden();
    await editor.getByRole('button', { name: 'Undo' }).click();
    await expect(editor.getByRole('button', { name: 'Image 3' })).toBeVisible();
    await editor.getByRole('button', { name: 'Undo' }).click();
    await expect(editor.getByRole('button', { name: 'Image 3' })).toBeHidden();
    await editor.getByRole('button', { name: /^Text: NEW FILM/ }).click();
    await shot('editor');

    const results = await new AxeBuilder({ page }).include('[aria-label="Edit story"]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

    /** Reads the picture that would be sent to Instagram. */
    const saved = async () => {
      const src = (await composer.locator('img[alt$="-story.jpg"]').getAttribute('src'))!;
      return page.evaluate(async (path) => {
        const blob = await (await fetch(path)).blob();
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        const near = (x: number, y: number, rgb: number[]) =>
          [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)].every((v, i) => Math.abs(v - rgb[i]!) < 24);
        return {
          type: blob.type,
          size: [bitmap.width, bitmap.height],
          textBox: near(540, 455, [225, 29, 72]),
          oldTextSpot: near(300, 960, [32, 64, 192]),
          line: near(400, 1300, [250, 204, 21]),
          photo: near(100, 800, [32, 64, 192]),
          guideNotSaved: near(540, 250, [26, 52, 157]),
        };
      }, new URL(src, page.url()).pathname);
    };
    await editor.getByRole('button', { name: 'Done' }).click();
    await expect(editor).toBeHidden();
    await expect(composer.locator('img[alt$="-story.jpg"]')).toHaveCount(1);
    expect(await saved()).toEqual({
      type: 'image/jpeg', size: [1080, 1920], textBox: true, oldTextSpot: true, line: true, photo: true,
      guideNotSaved: true,
    });
    await shot('story-done');

    // Opening it again keeps every layer editable instead of drawing over the flattened picture.
    await composer.getByRole('button', { name: 'Edit story' }).click();
    const text = editor.getByRole('button', { name: /^Text: NEW FILM/ });
    await text.click();
    await text.press('Delete');
    await editor.getByRole('button', { name: 'Done' }).click();
    await expect(editor).toBeHidden();
    await expect.poll(async () => (await saved()).textBox).toBe(false);
    expect((await saved()).line).toBe(true);

    // The handle resizes, and cancelling asks first and then changes nothing.
    await composer.getByRole('button', { name: 'Edit story' }).click();
    const emoji = editor.getByRole('button', { name: 'Emoji 🔥' });
    await emoji.click();
    const before = (await emoji.boundingBox())!;
    const handle = (await editor.getByTestId('transform-handle').boundingBox())!;
    await page.mouse.move(handle.x + 10, handle.y + 10);
    await page.mouse.down();
    await page.mouse.move(handle.x + 50, handle.y + 50, { steps: 5 });
    await page.mouse.up();
    expect((await emoji.boundingBox())!.width).toBeGreaterThan(before.width * 1.2);
    page.once('dialog', (d) => void d.accept());
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await expect(editor).toBeHidden();

    const [request] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith('/api/v1/posts') && r.method() === 'POST'),
      composer.getByRole('button', { name: 'Publish Now' }).click(),
    ]);
    expect(request.postDataJSON().variants[0]).toMatchObject({ format: 'STORY', items: [{ text: '' }] });
    expect(request.postDataJSON().variants[0].items[0].mediaIds).toHaveLength(1);
    await expect(page.getByRole('status').filter({ hasText: 'Published.' })).toBeVisible();
  });

  test('a draft can be reopened, changed and scheduled, and deleting asks first', async ({ page }) => {
    const shot = (name: string) =>
      process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve();
    await page.goto('/');
    await page.getByRole('button', { name: 'New Post' }).click();
    const composer = page.getByRole('dialog', { name: 'Create and schedule post' });
    await selectOnly(page, 'X');
    await composer.getByLabel('Post text').fill('Draft to edit');
    await composer.getByRole('button', { name: 'Save Draft' }).click();
    await expect(composer).toBeHidden();

    await page.getByRole('button', { name: 'Queue', exact: true }).click();
    await page.getByRole('heading', { name: 'Draft to edit' }).click();
    const details = page.getByRole('dialog', { name: 'Post details' });
    await details.getByRole('button', { name: 'Edit' }).click();
    const editor = page.getByRole('dialog', { name: 'Edit post' });
    await expect(editor.getByLabel('Post text')).toHaveValue('Draft to edit');
    await editor.getByLabel('Post text').fill('Edited and scheduled');
    await shot('edit-post');

    await editor.locator('input[type=datetime-local]').fill('2020-01-01T10:00');
    await editor.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(editor.getByText('That time has already passed')).toBeVisible();
    await editor.locator('input[type=datetime-local]').fill('2099-01-01T10:00');
    await editor.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(editor).toBeHidden();

    await expect(page.getByRole('heading', { name: 'Draft to edit' })).toBeHidden();
    const edited = page.getByRole('heading', { name: 'Edited and scheduled' });
    await expect(edited).toHaveCount(1);
    await edited.click();
    page.once('dialog', (d) => void d.dismiss());
    await details.getByRole('button', { name: 'Delete' }).click();
    await expect(details).toBeVisible();
    page.once('dialog', (d) => void d.accept());
    await details.getByRole('button', { name: 'Delete' }).click();
    await expect(details).toBeHidden();
    await expect(edited).toHaveCount(0);

    await page.getByRole('button', { name: 'Analytics', exact: true }).click();
    await expect(page.getByText('New views per day')).toBeVisible();
    await expect(page.getByText('Link Clicks')).toBeHidden();
    const stats = await (await page.request.get('/api/v1/analytics?days=30')).json();
    const charted = stats.series.reduce((sum: number, d: { views: number }) => sum + d.views, 0);
    expect(charted).toBeGreaterThan(0);
    expect(charted).toBe(stats.summary.views);
    if (process.env.SHOTS) await page.waitForTimeout(2500); // Let the chart finish drawing.
    await shot('analytics');
    await page.getByRole('button', { name: /^Automation/ }).click();
    await expect(page.getByText('When likes reach threshold')).toHaveCount(0);
    await shot('automation');
  });
});
