import { expect, test } from '@playwright/test';
import { createDocument, layerItem, trackErrors } from './helpers';

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
});
test.afterEach(() => {
  expect(errors, 'console / page errors').toEqual([]);
});

test('icon library: loads nothing until opened, searches, and adds an icon as editable shapes', async ({ page }) => {
  const iconRequests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/icons/')) iconRequests.push(new URL(r.url()).pathname);
  });
  await createDocument(page, 600, 400);
  expect(iconRequests).toEqual([]);

  await page.getByTestId('tool-icons').click();
  const modal = page.getByTestId('icon-library');
  await expect(modal).toBeVisible();
  await expect(page.getByTestId('icon-set-lucide')).toBeVisible();
  // Name lists only: no drawing chunks until results are on screen.
  await expect.poll(() => iconRequests.filter((u) => u.endsWith('/names.json')).length).toBeGreaterThan(10);

  await page.getByTestId('icon-set-lucide').click();
  await page.getByTestId('icon-search').fill('rocket');
  await expect(page.getByTestId('icon-count')).toContainText('match “rocket”');
  const first = page.getByTestId('icon-result').first();
  await expect(first).toHaveAttribute('data-icon', 'lucide:rocket');
  await expect(first.locator('img')).toBeVisible();
  // Only the chunk(s) holding the visible results were fetched, not the whole set.
  const lucideChunks = iconRequests.filter((u) => /\/icons\/lucide\/\d+\.json$/.test(u));
  expect(lucideChunks.length).toBeGreaterThan(0);
  expect(lucideChunks.length).toBeLessThan(5);

  // Search across every set finds icons from several of them.
  await page.getByTestId('icon-set-all').click();
  await page.getByTestId('icon-search').fill('heart');
  await expect(page.getByTestId('icon-result').first()).toHaveAttribute('data-icon', /^[\w-]+:heart$/);
  const prefixes = new Set((await page.getByTestId('icon-result').evaluateAll((els) => els.slice(0, 40).map((e) => e.getAttribute('data-icon')!.split(':')[0]))));
  expect(prefixes.size).toBeGreaterThan(3);

  // Pick a colour and add the icon: the modal closes and the icon becomes a shape layer.
  await page.getByTestId('icon-set-lucide').click();
  await page.getByTestId('icon-search').fill('rocket');
  await page.getByTestId('icon-color-hex').fill('#2563eb');
  await page.locator('[data-testid="icon-result"][data-icon="lucide:rocket"]').click();
  await expect(modal).toBeHidden();
  await expect(page.getByText('Added the “rocket” icon')).toBeVisible();
  const layers = page.getByTestId('layer-item');
  expect(await layers.count()).toBeGreaterThan(0);

  // Undo removes the whole icon in one step.
  await page.keyboard.press('Control+z');
  await expect(layers).toHaveCount(0);
});

test('K opens the icon library and Escape closes it', async ({ page }) => {
  await createDocument(page);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('k');
  await expect(page.getByTestId('icon-library')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('icon-library')).toBeHidden();
  await expect(layerItem(page, 'x')).toHaveCount(0);
});
