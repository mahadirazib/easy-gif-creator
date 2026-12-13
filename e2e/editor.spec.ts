import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspectGif } from '../src/lib/gifInspect';
import {
  canvasGeometry,
  canvasPixel,
  createDocument,
  downloadFrom,
  dropFiles,
  fillNumber,
  layerIdByName,
  layerItem,
  makePng,
  trackErrors,
} from './helpers';

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
});

test.afterEach(() => {
  expect(errors, 'console / page errors').toEqual([]);
});

async function addShape(page: Page, kind: string) {
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId(`shape-${kind}`).click();
}

async function num(page: Page, testId: string): Promise<number> {
  return Number(await page.getByTestId(testId).inputValue());
}

test('drag & drop images from the desktop become layers', async ({ page }) => {
  await createDocument(page, 500, 500);
  const a = await makePng(page, 200, 100);
  const b = await makePng(page, 120, 120, 1);
  await dropFiles(
    page,
    [
      { name: 'sneaker.png', mimeType: 'image/png', buffer: a },
      { name: 'logo.png', mimeType: 'image/png', buffer: b },
    ],
    'layer',
  );
  await expect(layerItem(page, 'sneaker')).toBeVisible();
  await expect(layerItem(page, 'logo')).toBeVisible();
  // Image layers keep their natural size when they fit.
  await layerItem(page, 'sneaker').click();
  await expect.poll(() => num(page, 'prop-w')).toBe(200);
  await expect.poll(() => num(page, 'prop-h')).toBe(100);
  // Unsupported files produce a friendly error, not a crash.
  await dropFiles(page, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }], 'layer');
  await expect(page.getByTestId('toast-error')).toContainText('No supported image');
});

test('image upload tool and background dialog', async ({ page }) => {
  await createDocument(page, 300, 250);
  const png = await makePng(page, 600, 400);
  await page.getByTestId('input-image').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
  await expect(layerItem(page, 'photo')).toBeVisible();
  // Scaled down to fit 80% of the canvas, aspect preserved.
  await expect.poll(() => num(page, 'prop-w')).toBe(240);
  await expect.poll(() => num(page, 'prop-h')).toBe(160);

  await page.getByTestId('tool-background').click();
  const dialog = page.getByTestId('background-dialog');
  await expect(dialog).toBeVisible();
  await fillNumber(page.getByTestId('bg-color-hex'), '#00ff00');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect.poll(() => canvasPixel(page, 2, 2)).toEqual([0, 255, 0, 255]);

  await page.getByTestId('tool-background').click();
  await page.getByTestId('bg-file').setInputFiles({ name: 'bg.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByTestId('toast-success').filter({ hasText: 'Background' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => canvasPixel(page, 2, 2)).not.toEqual([0, 255, 0, 255]);
});

test('move with snap-to-center, resize and rotate on the canvas', async ({ page }) => {
  await createDocument(page, 500, 500);
  await addShape(page, 'rect');
  // Size first: W/H resize around the centre, then position the top-left.
  await fillNumber(page.getByTestId('prop-w'), 100);
  await fillNumber(page.getByTestId('prop-h'), 100);
  await fillNumber(page.getByTestId('prop-x'), 20);
  await fillNumber(page.getByTestId('prop-y'), 30);

  const geo = await canvasGeometry(page);
  // Drag the rect's centre (70,80) to ~ (248,253): it should snap to the canvas centre (250,250).
  const from = geo.toScreen(70, 80);
  const to = geo.toScreen(248, 253);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await expect.poll(() => page.getByTestId('snap-guide').count()).toBeGreaterThan(0);
  await page.mouse.up();
  await expect(page.getByTestId('snap-guide')).toHaveCount(0);
  await expect.poll(() => num(page, 'prop-x')).toBe(200);
  await expect.poll(() => num(page, 'prop-y')).toBe(200);

  // Resize from the south-east handle by +50,+30 (doc px).
  const se = (await page.getByTestId('handle-se').boundingBox())!;
  const sx = se.x + se.width / 2;
  const sy = se.y + se.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 50 * geo.scale, sy + 30 * geo.scale, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round(await num(page, 'prop-w'))).toBe(150);
  await expect.poll(async () => Math.round(await num(page, 'prop-h'))).toBe(130);
  await expect.poll(() => num(page, 'prop-x')).toBe(200);

  // Rotate with the rotation handle: drag it to the right of the centre → ~90°.
  const rot = (await page.getByTestId('handle-rotate').boundingBox())!;
  const center = geo.toScreen(200 + 75, 200 + 65);
  await page.mouse.move(rot.x + rot.width / 2, rot.y + rot.height / 2);
  await page.mouse.down();
  await page.mouse.move(center.x + 60, center.y - 60, { steps: 4 });
  await page.mouse.move(center.x + 150, center.y + 1, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await num(page, 'prop-rotation')) - 90)).toBeLessThan(1.5);

  // Undo the rotation, then redo it.
  await page.keyboard.press('Control+z');
  await expect.poll(() => num(page, 'prop-rotation')).toBe(0);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => Math.abs((await num(page, 'prop-rotation')) - 90)).toBeLessThan(1.5);

  // Arrow-key nudge.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => num(page, 'prop-x')).toBe(201);
  await expect.poll(() => num(page, 'prop-y')).toBe(210);
});

test('draw a shape by dragging, marquee-select and align', async ({ page }) => {
  await createDocument(page, 500, 500);
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-draw-star').click();
  const geo = await canvasGeometry(page);
  const a = geo.toScreen(50, 60);
  const b = geo.toScreen(170, 140);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await expect(layerItem(page, 'Star 1')).toBeVisible();
  await expect.poll(async () => Math.abs((await num(page, 'prop-w')) - 120)).toBeLessThanOrEqual(1);
  await expect.poll(async () => Math.abs((await num(page, 'prop-h')) - 80)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');

  // Single selection aligns to the canvas.
  await page.getByTestId('align-right').click();
  await page.getByTestId('align-bottom').click();
  await expect.poll(async () => Math.round(await num(page, 'prop-x'))).toBe(380);
  await expect.poll(async () => Math.round(await num(page, 'prop-y'))).toBe(420);

  // Add another shape and marquee-select both from empty space.
  await addShape(page, 'heart');
  await page.keyboard.press('Escape');
  const m1 = geo.toScreen(2, 2);
  const m2 = geo.toScreen(498, 498);
  await page.mouse.move(m1.x, m1.y);
  await page.mouse.down();
  await page.mouse.move(m2.x, m2.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('alignment-bar')).toContainText('Align 2 layers');
});

test('layers panel: rename, hide, lock, duplicate, reorder, delete', async ({ page }) => {
  await createDocument(page, 500, 500);
  await addShape(page, 'rect');
  await addShape(page, 'circle');
  await page.getByTestId('tool-text').click();
  const geo = await canvasGeometry(page);
  const p = geo.toScreen(250, 60);
  await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.type('Hello');
  await page.keyboard.press('Escape');

  const names = () => page.getByTestId('layer-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-layer-name')));
  expect(await names()).toEqual(['Text 1', 'Circle 1', 'Rectangle 1']);

  // Rename by double-click.
  await layerItem(page, 'Circle 1').getByTestId('layer-name').dblclick();
  await page.getByTestId('layer-rename-input').fill('Badge');
  await page.keyboard.press('Enter');
  await expect(layerItem(page, 'Badge')).toBeVisible();

  // Up/down buttons.
  await layerItem(page, 'Rectangle 1').hover();
  await layerItem(page, 'Rectangle 1').getByTestId('layer-up').click();
  expect(await names()).toEqual(['Text 1', 'Rectangle 1', 'Badge']);

  // Drag-to-reorder: drag Badge above Text 1.
  await layerItem(page, 'Badge').dragTo(layerItem(page, 'Text 1'), { targetPosition: { x: 40, y: 4 } });
  expect(await names()).toEqual(['Badge', 'Text 1', 'Rectangle 1']);

  // Visibility hides it from the canvas; lock prevents canvas selection.
  const badgeId = await layerIdByName(page, 'Badge');
  // The rectangle's corner (outside the circle) is only covered by the rectangle.
  await layerItem(page, 'Rectangle 1').getByTestId('layer-visibility').click();
  await expect(layerItem(page, 'Rectangle 1')).toHaveClass(/opacity-50/);
  await expect.poll(() => canvasPixel(page, 160, 160)).toEqual([255, 255, 255, 255]);
  await layerItem(page, 'Rectangle 1').getByTestId('layer-visibility').click();
  await expect.poll(() => canvasPixel(page, 160, 160)).toEqual([239, 68, 68, 255]);
  await layerItem(page, 'Badge').hover();
  await layerItem(page, 'Badge').getByTestId('layer-lock').click();
  await page.keyboard.press('Escape');
  const c = geo.toScreen(250, 250);
  await page.mouse.click(c.x, c.y); // hits the unlocked rectangle underneath instead
  await expect(page.getByTestId(`selection-${badgeId}`)).toHaveCount(0);
  await expect(page.getByTestId('prop-name')).toHaveValue('Rectangle 1');

  // Duplicate & delete via the panel, and Delete key.
  await layerItem(page, 'Text 1').hover();
  await layerItem(page, 'Text 1').getByTestId('layer-duplicate').click();
  await expect(layerItem(page, 'Text 1 copy')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(layerItem(page, 'Text 1 copy')).toHaveCount(0);
  await layerItem(page, 'Rectangle 1').hover();
  await layerItem(page, 'Rectangle 1').getByTestId('layer-delete').click();
  expect(await names()).toEqual(['Badge', 'Text 1']);

  // Context menu duplicate/delete.
  await layerItem(page, 'Text 1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate Layer' }).click();
  await expect(layerItem(page, 'Text 1 copy')).toBeVisible();
  await layerItem(page, 'Text 1 copy').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Layer' }).click();
  await expect(layerItem(page, 'Text 1 copy')).toHaveCount(0);

  // Undo brings back the deleted layer.
  await page.keyboard.press('Control+z');
  await expect(layerItem(page, 'Text 1 copy')).toBeVisible();
});

test('double-click edits text in place and text properties apply', async ({ page }) => {
  await createDocument(page, 500, 500);
  await page.getByTestId('tool-text').click();
  const geo = await canvasGeometry(page);
  const p = geo.toScreen(250, 250);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.type('SALE');
  await page.keyboard.press('Escape');
  const w1 = await num(page, 'prop-w');

  await page.mouse.dblclick(p.x, p.y);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type(' TODAY');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prop-text')).toHaveValue('SALE TODAY');
  await expect.poll(() => num(page, 'prop-w')).toBeGreaterThan(w1);

  await page.getByTestId('prop-font').selectOption({ label: 'Georgia' });
  await page.getByTestId('prop-italic').click();
  await page.getByTestId('prop-text-shadow').check();
  const save = await downloadFrom(page, () => page.getByTestId('btn-save').click());
  const t = JSON.parse(save.bytes.toString()).document.layers[0];
  expect(t).toMatchObject({ text: 'SALE TODAY', fontStyle: 'italic', shadowEnabled: true });
  expect(t.fontFamily).toContain('Georgia');
});

test('timeline: duration, fps, frame stepping and layer visibility window', async ({ page }) => {
  await createDocument(page, 200, 200);
  await addShape(page, 'rect');
  await fillNumber(page.getByTestId('prop-start'), 1);
  await fillNumber(page.getByTestId('prop-end'), 2);
  await fillNumber(page.getByTestId('timeline-duration'), 4);
  await page.getByTestId('timeline-fps').selectOption('10');
  await expect(page.getByTestId('frame-display')).toHaveText('frame 1/40');

  // Outside its window the red rect isn't drawn; inside it is.
  await expect.poll(() => canvasPixel(page, 100, 100)).toEqual([255, 255, 255, 255]);
  // Move focus off the FPS <select> (shortcuts are ignored while a form field is focused).
  await page.getByTestId('timeline-fps').blur();
  for (let i = 0; i < 15; i++) await page.keyboard.press('.');
  await expect(page.getByTestId('time-display')).toHaveText(/^1\.50s/);
  await expect.poll(() => canvasPixel(page, 100, 100)).toEqual([239, 68, 68, 255]);
  await page.keyboard.press('Home');
  await expect(page.getByTestId('time-display')).toHaveText(/^0\.00s/);

  // Loop off: playback stops at the end.
  await page.getByTestId('btn-loop').click();
  await expect(page.getByTestId('btn-loop')).toHaveAttribute('aria-pressed', 'false');
  await fillNumber(page.getByTestId('timeline-duration'), 0.5);
  await page.getByTestId('btn-play').click();
  await expect(page.getByTestId('btn-play')).toHaveText(/Play/, { timeout: 5000 });
  await expect(page.getByTestId('time-display')).toHaveText(/^0\.40s/);
});

test('transparent background exports a transparent GIF at a custom size and loop count', async ({ page }) => {
  await createDocument(page, 200, 120, 'transparent');
  await addShape(page, 'circle');
  await page.getByTestId('preset-bounce').click();
  await page.getByTestId('btn-export').click();
  await page.getByTestId('export-fps').selectOption('10');
  await page.getByTestId('export-loop').selectOption('custom');
  await fillNumber(page.getByTestId('export-loop-times'), 3);
  await page.getByTestId('export-scale').selectOption('0.5');
  await page.getByTestId('export-filename').fill('my badge');
  const workerSpawned = page.waitForEvent('worker');
  const gif = await downloadFrom(page, () => page.getByTestId('export-start').click());
  // Encoding ran off the main thread.
  expect((await workerSpawned).url()).toMatch(/gif\.worker/);
  expect(gif.download.suggestedFilename()).toBe('my-badge.gif');
  const info = inspectGif(new Uint8Array(gif.bytes));
  expect([info.width, info.height]).toEqual([100, 60]);
  expect(info.frameCount).toBe(30);
  expect(info.loopCount).toBe(2); // play 3 times = 2 repeats
  expect(info.frames.every((f) => f.transparent)).toBe(true);
  expect(info.totalDurationCs).toBe(300);
});

test('export can be cancelled and re-run', async ({ page }) => {
  await createDocument(page, 1080, 1080);
  await addShape(page, 'star');
  await page.getByTestId('preset-spin').click();
  await fillNumber(page.getByTestId('timeline-duration'), 6);
  await page.getByTestId('btn-export').click();
  await page.getByTestId('export-fps').selectOption('30');
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-progress')).toBeVisible();
  await page.getByTestId('export-cancel').click();
  await expect(page.getByTestId('export-progress')).toBeHidden();
  await expect(page.getByTestId('export-start')).toBeEnabled();
  await page.getByTestId('export-fps').selectOption('5');
  const gif = await downloadFrom(page, () => page.getByTestId('export-start').click());
  const info = inspectGif(new Uint8Array(gif.bytes));
  expect(info.frameCount).toBe(30);
  expect([info.width, info.height]).toEqual([1080, 1080]);
});

test('opening an invalid project shows an error and keeps the current document', async ({ page }, testInfo) => {
  await createDocument(page, 500, 500);
  await addShape(page, 'rect');
  mkdirSync(testInfo.outputDir, { recursive: true });
  const bad = join(testInfo.outputDir, 'bad.json');
  writeFileSync(bad, JSON.stringify({ hello: 'world' }));
  await page.getByTestId('input-open-project').setInputFiles(bad);
  await expect(page.getByTestId('toast-error')).toContainText('not an Easy Motion Creator project');
  await expect(page.getByTestId('layer-item')).toHaveCount(1);

  const broken = join(testInfo.outputDir, 'broken.json');
  writeFileSync(broken, '{"app": "easy-gif');
  await page.getByTestId('input-open-project').setInputFiles(broken);
  await expect(page.getByTestId('toast-error').last()).toContainText('not valid JSON');
});

test('new document from the header with a preset replaces the current one', async ({ page }) => {
  await createDocument(page, 500, 500);
  await addShape(page, 'rect');
  await page.getByTestId('btn-new').click();
  await expect(page.getByTestId('new-document-dialog')).toContainText('replaces the current one');
  await page.getByTestId('preset-size-ad').click();
  await page.getByTestId('new-doc-create').click();
  await expect(page.getByTestId('doc-dimensions')).toHaveText('300 × 250 px');
  await expect(page.getByTestId('layer-item')).toHaveCount(0);

  // Zoom controls.
  const before = await page.getByTestId('zoom-level').textContent();
  await page.getByTestId('btn-zoom-in').click();
  expect(await page.getByTestId('zoom-level').textContent()).not.toBe(before);
  await page.getByTestId('zoom-level').click();
  await expect(page.getByTestId('zoom-level')).toHaveText('100%');
  await page.getByTestId('btn-zoom-fit').click();
  await expect(page.getByTestId('zoom-level')).toHaveText(before!);
});
