import { expect, test } from '@playwright/test';
import { createDocument, trackErrors } from './helpers';

test('app boots with the new-document dialog and no errors', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await expect(page).toHaveTitle(/^Easy Motion Creator – /);
  await expect(page.getByTestId('new-document-dialog')).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/01-startup.png' });
  await page.getByTestId('new-doc-cancel').click();
  await expect(page.getByTestId('stage-canvas')).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/02-empty-editor.png' });
  expect(errors).toEqual([]);
});

test('workspace regions do not overlap and fit the viewport', async ({ page }) => {
  const errors = trackErrors(page);
  await createDocument(page, 800, 600);
  const vp = page.viewportSize()!;
  const ids = ['header', 'toolbar', 'alignment-bar', 'workspace', 'sidebar', 'timeline'];
  const boxes = await Promise.all(ids.map(async (id) => ({ id, box: (await page.getByTestId(id).boundingBox())! })));
  for (const { id, box } of boxes) {
    expect(box, id).toBeTruthy();
    expect(box.width, `${id} width`).toBeGreaterThan(30);
    expect(box.height, `${id} height`).toBeGreaterThan(30);
    expect(box.x + box.width, `${id} right edge`).toBeLessThanOrEqual(vp.width + 0.5);
    expect(box.y + box.height, `${id} bottom edge`).toBeLessThanOrEqual(vp.height + 0.5);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].box;
      const b = boxes[j].box;
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      expect(overlapX > 1 && overlapY > 1, `${boxes[i].id} overlaps ${boxes[j].id}`).toBe(false);
    }
  }
  // The whole fitted canvas is visible inside the workspace.
  const ws = (await page.getByTestId('workspace').boundingBox())!;
  const canvas = (await page.getByTestId('stage-canvas').boundingBox())!;
  expect(canvas.x).toBeGreaterThanOrEqual(ws.x);
  expect(canvas.y).toBeGreaterThanOrEqual(ws.y);
  expect(canvas.x + canvas.width).toBeLessThanOrEqual(ws.x + ws.width + 0.5);
  expect(canvas.y + canvas.height).toBeLessThanOrEqual(ws.y + ws.height + 0.5);
  expect(errors).toEqual([]);
});
