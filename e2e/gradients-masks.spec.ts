import { expect, test, type Page } from '@playwright/test';
import { inspectGif } from '../src/lib/gifInspect';
import { canvasGeometry, canvasPixel, createDocument, downloadFrom, fillNumber, layerIdByName, layerItem, trackErrors } from './helpers';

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

const lum = ([r, g, b]: number[]) => (r + g + b) / 3;

/** The most strongly red-ish and blue-ish "ink" pixels in the left / right quarter of all non-white pixels. */
async function inkEnds(page: Page) {
  return page.getByTestId('stage-canvas').evaluate((c: HTMLCanvasElement) => {
    const w = Number(c.dataset.docWidth);
    const h = Number(c.dataset.docHeight);
    const scratch = document.createElement('canvas');
    scratch.width = w;
    scratch.height = h;
    const ctx = scratch.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(c, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let minX = w;
    let maxX = -1;
    const ink = (i: number) => d[i] + d[i + 1] + d[i + 2] < 600;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink((y * w + x) * 4)) ((minX = Math.min(minX, x)), (maxX = Math.max(maxX, x)));
    const q = (maxX - minX) / 4;
    let leftRed = -999;
    let rightBlue = -999;
    for (let y = 0; y < h; y++)
      for (let x = minX; x <= maxX; x++) {
        const i = (y * w + x) * 4;
        if (!ink(i)) continue;
        if (x < minX + q) leftRed = Math.max(leftRed, d[i] - d[i + 2]);
        if (x > maxX - q) rightBlue = Math.max(rightBlue, d[i + 2] - d[i]);
      }
    return { leftRed, rightBlue, width: maxX - minX };
  });
}

test('shape gradients: linear, angle, radial, stops, reverse, keyframed angle, saved and exported', async ({ page }) => {
  await createDocument(page, 300, 300);
  await addShape(page, 'rect'); // 120×120 at (90,90)

  // Solid by default, with the classic colour field.
  await expect(page.getByTestId('fill-type-solid')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('prop-fill')).toBeVisible();

  await page.getByTestId('fill-type-linear').click();
  await expect(page.getByTestId('fill-gradient-preview')).toBeVisible();
  await expect(page.getByTestId('fill-stop-marker')).toHaveCount(2);
  await fillNumber(page.getByTestId('fill-stop-color-0-hex'), '#000000');
  await fillNumber(page.getByTestId('fill-stop-color-1-hex'), '#ffffff');

  // 90° = left → right.
  await expect.poll(async () => lum(await canvasPixel(page, 91, 150))).toBeLessThan(20);
  expect(lum(await canvasPixel(page, 209, 150))).toBeGreaterThan(235);
  expect(Math.abs(lum(await canvasPixel(page, 150, 150)) - 128)).toBeLessThan(12);

  // 180° = top → bottom.
  await fillNumber(page.getByTestId('fill-angle'), 180);
  await expect.poll(async () => lum(await canvasPixel(page, 150, 91))).toBeLessThan(20);
  expect(lum(await canvasPixel(page, 150, 209))).toBeGreaterThan(235);
  expect(Math.abs(lum(await canvasPixel(page, 91, 150)) - 128)).toBeLessThan(12);

  // Radial: dark centre, light edge. Reverse flips it.
  await page.getByTestId('fill-type-radial').click();
  await expect(page.getByTestId('fill-angle')).toHaveCount(0);
  await expect.poll(async () => lum(await canvasPixel(page, 150, 150))).toBeLessThan(10);
  expect(lum(await canvasPixel(page, 150, 92))).toBeGreaterThan(220);
  await page.getByTestId('fill-reverse').click();
  await expect.poll(async () => lum(await canvasPixel(page, 150, 150))).toBeGreaterThan(245);

  // Stops: add (button + click on the bar), remove (trash + double-click), max 8 / min 2.
  await page.getByTestId('fill-stop-add').click();
  await expect(page.getByTestId('fill-stop-marker')).toHaveCount(3);
  const bar = (await page.getByTestId('fill-gradient-bar').boundingBox())!;
  await page.mouse.click(bar.x + bar.width * 0.8, bar.y + bar.height / 2);
  await expect(page.getByTestId('fill-stop-marker')).toHaveCount(4);
  await expect(page.getByTestId('fill-stop-offset-3')).toHaveValue(/^(79|80|81)(\.\d)?$/);
  await page.getByTestId('fill-stop-remove-3').click();
  await page.getByTestId('fill-stop-marker').nth(2).dblclick();
  await expect(page.getByTestId('fill-stop-marker')).toHaveCount(2);
  await expect(page.getByTestId('fill-stop-remove-0')).toBeDisabled();

  // Drag a stop marker: moving the (now white, offset 0) stop to the middle makes the centre white-ish.
  const m = (await page.getByTestId('fill-stop-marker').first().boundingBox())!;
  await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.25, m.y + m.height / 2, { steps: 4 });
  await page.mouse.move(bar.x + bar.width * 0.5, m.y + m.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('fill-stop-offset-0')).toHaveValue(/^(4[6-9]|5[0-4])(\.\d)?$/);
  // Undo restores the stop position in one step.
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('fill-stop-offset-0')).toHaveValue('0');

  // Keyframe the angle: 0° at the start, 360° at the end → a rotating gradient.
  await page.getByTestId('fill-type-linear').click();
  await fillNumber(page.getByTestId('fill-angle'), 0);
  await page.keyboard.press('Home');
  await page.getByTestId('key-gradientAngle').click();
  await expect(page.getByTestId('key-gradientAngle')).toHaveAttribute('data-state', 'on-key');
  await page.keyboard.press('End');
  await fillNumber(page.getByTestId('fill-angle'), 360);
  await page.keyboard.press('Home');
  const topMinusBottom = async () => lum(await canvasPixel(page, 150, 92)) - lum(await canvasPixel(page, 150, 208));
  await expect.poll(async () => Math.abs(await topMinusBottom())).toBeGreaterThan(200);
  const atStart = await topMinusBottom();
  // Halfway through the 0→360° track the gradient points the other way: top and bottom swap.
  for (let i = 0; i < 22; i++) await page.keyboard.press('.');
  await expect(page.getByTestId('frame-display')).toHaveText('frame 23/45');
  await expect.poll(async () => (await topMinusBottom()) * Math.sign(atStart)).toBeLessThan(-200);
  await page.screenshot({ path: 'test-results/screens/06-gradient.png' });

  const saved = await downloadFrom(page, () => page.getByTestId('btn-save').click());
  const layer = JSON.parse(saved.bytes.toString()).document.layers[0];
  expect(layer).toMatchObject({ fillType: 'linear' });
  expect(layer.gradientStops).toHaveLength(2);
  expect(layer.keyframes.gradientAngle.map((k: { value: number }) => k.value)).toEqual([0, 360]);

  await page.getByTestId('btn-export').click();
  const gif = await downloadFrom(page, () => page.getByTestId('export-start').click());
  const info = inspectGif(new Uint8Array(gif.bytes));
  expect(new Set(info.frames.map((f) => f.hash)).size).toBeGreaterThan(30);
});

test('text can be filled with a gradient', async ({ page }) => {
  await createDocument(page, 400, 200);
  await page.getByTestId('tool-text').click();
  const g = await canvasGeometry(page);
  await page.mouse.click(g.toScreen(200, 100).x, g.toScreen(200, 100).y);
  await expect(page.getByTestId('text-editor')).toBeFocused();
  await page.keyboard.type('GRADIENT');
  await page.keyboard.press('Escape'); // commit the inline edit
  await expect(page.getByTestId('prop-text')).toHaveValue('GRADIENT');
  await fillNumber(page.getByTestId('prop-font-size'), 60);

  await page.getByTestId('text-fill-type-linear').click();
  await fillNumber(page.getByTestId('text-fill-stop-color-0-hex'), '#ff0000');
  await fillNumber(page.getByTestId('text-fill-stop-color-1-hex'), '#0000ff');
  await expect.poll(async () => (await inkEnds(page)).leftRed).toBeGreaterThan(150);
  const ends = await inkEnds(page);
  expect(ends.rightBlue).toBeGreaterThan(150);
  expect(ends.width).toBeGreaterThan(150);

  // Back to solid: the text is one colour again (no blue at the right end).
  await page.getByTestId('text-fill-type-solid').click();
  await fillNumber(page.getByTestId('prop-text-color-hex'), '#ff0000');
  await expect.poll(async () => (await inkEnds(page)).rightBlue).toBeLessThan(0);
});

test('masks: show inside, cut out, mask is not drawn, click-through, animated mask, delete', async ({ page }) => {
  await createDocument(page, 300, 300);
  await addShape(page, 'rect'); // red 120×120 at (90,90)
  await addShape(page, 'circle'); // same box, on top
  const rectId = await layerIdByName(page, 'Rectangle 1');
  const circleId = await layerIdByName(page, 'Circle 1');
  await fillNumber(page.getByTestId('prop-fill-hex'), '#0000ff'); // blue circle (would be visible if drawn)
  const RED = [239, 68, 68, 255];
  const WHITE = [255, 255, 255, 255];

  // Mask the rectangle with the circle.
  await layerItem(page, 'Rectangle 1').click();
  await page.getByTestId('prop-mask').selectOption(circleId);
  await expect(page.getByTestId('mask-mode-inside')).toHaveAttribute('aria-checked', 'true');
  await expect(layerItem(page, 'Circle 1').getByTestId('layer-mask-badge')).toBeVisible();
  await expect(layerItem(page, 'Rectangle 1').getByTestId('layer-masked-badge')).toHaveText('◐ in');

  await page.keyboard.press('Escape'); // deselect so nothing is ghosted
  await expect.poll(() => canvasPixel(page, 150, 150)).toEqual(RED); // rect shows through the circle; the blue circle itself isn't drawn
  expect(await canvasPixel(page, 93, 93)).toEqual(WHITE); // rect corner outside the circle is cropped

  // The invisible mask doesn't steal clicks: clicking the centre selects the rectangle.
  const g = await canvasGeometry(page);
  await page.mouse.click(g.toScreen(150, 150).x, g.toScreen(150, 150).y);
  await expect(page.getByTestId('prop-name')).toHaveValue('Rectangle 1');

  // Cut out: the circle punches a hole.
  await page.getByTestId('mask-mode-outside').click();
  await page.keyboard.press('Escape');
  await expect.poll(() => canvasPixel(page, 150, 150)).toEqual(WHITE);
  expect(await canvasPixel(page, 93, 93)).toEqual(RED);

  // Selecting the mask ghosts it on the canvas (editor only) and shows the note.
  await page.getByTestId(`layer-item`).filter({ hasText: 'Circle 1' }).click();
  await expect(page.getByTestId('mask-source-note')).toBeVisible();
  const ghost = await canvasPixel(page, 150, 150);
  expect(ghost[2]).toBeGreaterThan(ghost[1] + 40); // faint blue
  expect(ghost[0]).toBeGreaterThan(120);

  // Animate the mask: show-inside with a 1s fade-in on the circle → the rect reveals over time.
  await layerItem(page, 'Rectangle 1').click();
  await page.getByTestId('mask-mode-inside').click();
  await layerItem(page, 'Circle 1').click();
  await fillNumber(page.getByTestId('prop-fade-in'), 1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await expect.poll(() => canvasPixel(page, 150, 150)).toEqual(WHITE);
  await page.keyboard.press('End');
  await expect.poll(() => canvasPixel(page, 150, 150)).toEqual(RED);

  // Saved with the mask; GIF export applies it (first frame blank, last frame red centre).
  const saved = await downloadFrom(page, () => page.getByTestId('btn-save').click());
  const layers = JSON.parse(saved.bytes.toString()).document.layers;
  expect(layers.find((l: { id: string }) => l.id === rectId)).toMatchObject({ maskId: circleId, maskMode: 'inside' });
  await page.getByTestId('btn-export').click();
  const gif = await downloadFrom(page, () => page.getByTestId('export-start').click());
  const info = inspectGif(new Uint8Array(gif.bytes));
  expect(info.frames[0].hash).not.toBe(info.frames.at(-1)!.hash);
  await page.keyboard.press('Escape');

  // Releasing / deleting the mask restores the full rectangle.
  await layerItem(page, 'Circle 1').click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('layer-item')).toHaveCount(1);
  await expect(page.getByTestId('layer-masked-badge')).toHaveCount(0);
  await expect.poll(() => canvasPixel(page, 93, 93)).toEqual(RED);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('layer-item')).toHaveCount(2);
  await expect(layerItem(page, 'Rectangle 1').getByTestId('layer-masked-badge')).toBeVisible();
});
