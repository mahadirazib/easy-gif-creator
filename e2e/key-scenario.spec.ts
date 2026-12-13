import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { inspectGif } from '../src/lib/gifInspect';
import {
  canvasGeometry,
  canvasPixel,
  canvasSnapshot,
  createDocument,
  downloadFrom,
  dropFiles,
  fillNumber,
  layerIdByName,
  layerItem,
  makePng,
  trackErrors,
} from './helpers';

test('key scenario: 75% OFF promo badge — build, animate, save, reload, restore, export', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);

  // 1. 500×500 document + product background image dropped from the "desktop".
  await createDocument(page, 500, 500);
  const product = await makePng(page, 800, 600);
  await dropFiles(page, [{ name: 'product.png', mimeType: 'image/png', buffer: product }], 'background');
  await expect(page.getByTestId('toast-success').filter({ hasText: 'Background' })).toBeVisible();
  await expect.poll(() => canvasPixel(page, 5, 5)).not.toEqual([255, 255, 255, 255]);

  // 2a. Filled circle.
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-circle').click();
  await expect(layerItem(page, 'Circle 1')).toBeVisible();
  await fillNumber(page.getByTestId('prop-fill-hex'), '#e11d48');
  await fillNumber(page.getByTestId('prop-w'), 240);
  await fillNumber(page.getByTestId('prop-h'), 240);

  // 2b. Outline-only circle on top: No Fill + thick stroke.
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-circle').click();
  await expect(layerItem(page, 'Circle 2')).toBeVisible();
  await page.getByTestId('prop-no-fill').check();
  await page.getByTestId('prop-stroke-enabled').check();
  await fillNumber(page.getByTestId('prop-stroke-width'), 14);
  await fillNumber(page.getByTestId('prop-stroke-hex'), '#facc15');
  await fillNumber(page.getByTestId('prop-w'), 300);
  await fillNumber(page.getByTestId('prop-h'), 300);
  await expect(page.getByTestId('prop-fill')).toBeDisabled();

  // The hollow centre of the ring shows the red circle underneath.
  await expect.poll(() => canvasPixel(page, 250, 250)).toEqual([225, 29, 72, 255]);

  // 3. Text "75% OFF" placed off-centre with the text tool, typed in place.
  await page.getByTestId('tool-text').click();
  const geo = await canvasGeometry(page);
  const spot = geo.toScreen(90, 60);
  await page.mouse.click(spot.x, spot.y);
  const editor = page.getByTestId('text-editor');
  await expect(editor).toBeFocused();
  await page.keyboard.type('75% OFF');
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(layerItem(page, 'Text 1')).toBeVisible();
  await expect(page.getByTestId('prop-text')).toHaveValue('75% OFF');
  await fillNumber(page.getByTestId('prop-font-size'), 56);
  await fillNumber(page.getByTestId('prop-text-color-hex'), '#ffffff');
  await page.getByTestId('prop-text-stroke').check();

  // Centre the text inside the filled circle with the alignment toolbar.
  await layerItem(page, 'Circle 1').click();
  await layerItem(page, 'Text 1').click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('alignment-bar')).toContainText('Align 2 layers');
  await page.getByTestId('align-centerH').click();
  await page.getByTestId('align-middleV').click();

  // Right-click on the canvas (inside the red circle, not on text/ring) → Bring to Front.
  const redSpot = geo.toScreen(250, 160);
  await page.mouse.click(redSpot.x, redSpot.y, { button: 'right' });
  const menu = page.getByTestId('context-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toContainText('Circle 1');
  for (const label of ['Bring to Front', 'Bring Forward', 'Send Backward', 'Send to Back', 'Duplicate Layer', 'Delete Layer']) {
    await expect(menu.getByRole('menuitem', { name: label })).toBeVisible();
  }
  await menu.getByRole('menuitem', { name: 'Bring to Front' }).click();
  await expect(menu).toBeHidden();
  const order = () => page.getByTestId('layer-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-layer-name')));
  expect(await order()).toEqual(['Circle 1', 'Text 1', 'Circle 2']);

  // The text is now hidden behind the circle — fix stacking from the layers panel context menu.
  await layerItem(page, 'Text 1').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Bring to Front' }).click();
  expect(await order()).toEqual(['Text 1', 'Circle 1', 'Circle 2']);
  await page.screenshot({ path: 'test-results/screens/03-badge-built.png' });

  // 4. Pulse on the badge text, Blink on the outer ring.
  await layerItem(page, 'Text 1').click();
  await page.getByTestId('preset-pulse').click();
  await expect(page.getByTestId('preset-pulse')).toHaveAttribute('aria-pressed', 'true');
  await layerItem(page, 'Circle 2').click();
  await page.getByTestId('preset-blink').click();

  // 5. Timeline: the ring appears at ~0.5s (drag the start handle of its bar).
  const ringId = await layerIdByName(page, 'Circle 2');
  const bar = page.getByTestId(`timeline-bar-${ringId}`);
  const barBox = (await bar.boundingBox())!;
  const ruler = (await page.getByTestId('timeline-ruler').boundingBox())!;
  const pxPerSec = (ruler.width - 28) / 3;
  await page.mouse.move(barBox.x + 3, barBox.y + barBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(barBox.x + 3 + pxPerSec * 0.25, barBox.y + barBox.height / 2, { steps: 4 });
  await page.mouse.move(barBox.x + 3 + pxPerSec * 0.5, barBox.y + barBox.height / 2, { steps: 4 });
  await page.mouse.up();
  const ringStart = Number(await bar.getAttribute('data-start'));
  expect(ringStart).toBeGreaterThan(0.3);
  expect(ringStart).toBeLessThan(0.7);
  expect(Math.abs(ringStart * 15 - Math.round(ringStart * 15))).toBeLessThan(1e-6); // snapped to a frame
  await expect(page.getByTestId('prop-start')).toHaveValue(String(Number(ringStart.toFixed(2))));

  // Preview: Play → time advances and the frame changes; Pause; Stop → back to frame 0.
  await page.getByTestId('btn-stop').click();
  const frame0 = await canvasSnapshot(page);
  await page.getByTestId('btn-play').click();
  await expect(page.getByTestId('btn-play')).toHaveText(/Pause/);
  await expect.poll(() => page.getByTestId('time-display').textContent()).not.toMatch(/^0\.00s/);
  await page.getByTestId('btn-play').click(); // pause
  await expect(page.getByTestId('btn-play')).toHaveText(/Play/);
  const pausedAt = await page.getByTestId('time-display').textContent();
  await page.waitForTimeout(300);
  expect(await page.getByTestId('time-display').textContent()).toBe(pausedAt);
  // Scrub to the pulse peak (0.5s) — frame differs from frame 0.
  const scrub = 8 + 0.5 * pxPerSec;
  await page.mouse.click(ruler.x + scrub, ruler.y + ruler.height / 2);
  await expect(page.getByTestId('time-display')).toHaveText(/^0\.(47|53)s/);
  expect(await canvasSnapshot(page)).not.toEqual(frame0);
  await page.getByTestId('btn-stop').click();
  await expect(page.getByTestId('time-display')).toHaveText(/^0\.00s/);
  expect(await canvasSnapshot(page)).toEqual(frame0);

  // 6. Save → inspect JSON.
  const saved = await downloadFrom(page, () => page.getByTestId('btn-save').click());
  expect(saved.download.suggestedFilename()).toMatch(/\.json$/);
  const project = JSON.parse(saved.bytes.toString('utf8'));
  expect(project.app).toBe('easy-motion-creator');
  const d = project.document;
  expect([d.width, d.height]).toEqual([500, 500]);
  expect(d.background.type).toBe('image');
  expect(d.background.image).toMatch(/^data:image\/png;base64,/);
  expect(d.layers.map((l: { name: string }) => l.name)).toEqual(['Circle 2', 'Circle 1', 'Text 1']);
  const [ring, circle, text] = d.layers;
  expect(ring).toMatchObject({ type: 'shape', shape: 'circle', fillEnabled: false, strokeEnabled: true, strokeWidth: 14, stroke: '#facc15', width: 300, height: 300 });
  expect(ring.animation.preset).toBe('blink');
  expect(ring.startTime).toBe(ringStart);
  expect(circle).toMatchObject({ fillEnabled: true, fill: '#e11d48', width: 240, height: 240 });
  expect(text).toMatchObject({ type: 'text', text: '75% OFF', fontSize: 56, color: '#ffffff', strokeEnabled: true });
  expect(text.animation.preset).toBe('pulse');
  // Text is centred inside the circle.
  expect(Math.abs(text.x + text.width / 2 - (circle.x + circle.width / 2))).toBeLessThan(0.6);
  expect(Math.abs(text.y + text.height / 2 - (circle.y + circle.height / 2))).toBeLessThan(0.6);

  // Reload the page: everything is gone…
  await page.reload();
  await expect(page.getByTestId('new-document-dialog')).toBeVisible();
  await page.getByTestId('new-doc-cancel').click();
  await expect(page.getByTestId('layer-item')).toHaveCount(0);

  // …then Open Project restores it identically.
  await page.getByTestId('input-open-project').setInputFiles(saved.path);
  await expect(page.getByTestId('toast-success').filter({ hasText: 'Opened' })).toBeVisible();
  await expect(page.getByTestId('layer-item')).toHaveCount(3);
  expect(await order()).toEqual(['Text 1', 'Circle 1', 'Circle 2']);
  await expect(page.getByTestId('doc-dimensions')).toHaveText('500 × 500 px');
  await expect.poll(() => canvasSnapshot(page)).toEqual(frame0);

  const resaved = await downloadFrom(page, () => page.getByTestId('btn-save').click());
  expect(JSON.parse(resaved.bytes.toString('utf8')).document).toEqual(d);

  // 7. Export GIF → valid animated GIF with the right size, frame count and timing.
  await page.getByTestId('btn-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await expect(page.getByTestId('export-summary')).toContainText('500×500px · 45 frames');
  const gif = await downloadFrom(page, () => page.getByTestId('export-start').click());
  expect(gif.download.suggestedFilename()).toBe('animation.gif');
  await expect(page.getByTestId('export-result')).toBeVisible();
  await expect(page.getByTestId('export-progress-bar')).toHaveAttribute('aria-valuenow', '100');

  mkdirSync('test-results/screens', { recursive: true });
  writeFileSync('test-results/screens/badge.gif', gif.bytes);
  const info = inspectGif(new Uint8Array(gif.bytes));
  expect(info.version).toBe('GIF89a');
  expect([info.width, info.height]).toEqual([500, 500]);
  expect(info.frameCount).toBe(45);
  expect(info.loopCount).toBe(0);
  expect(info.totalDurationCs).toBe(300);
  expect(info.frames.every((f) => f.width === 500 && f.height === 500)).toBe(true);
  // It actually animates: pulse/blink produce many distinct frames.
  expect(new Set(info.frames.map((f) => f.hash)).size).toBeGreaterThan(5);

  // The browser can decode it.
  const decoded = await page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/gif;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    return [bmp.width, bmp.height];
  }, gif.bytes.toString('base64'));
  expect(decoded).toEqual([500, 500]);
  await page.screenshot({ path: 'test-results/screens/04-exported.png' });

  expect(errors).toEqual([]);
});
