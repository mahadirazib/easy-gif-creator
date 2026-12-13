import { expect, test, type Page } from '@playwright/test';
import { inspectGif } from '../src/lib/gifInspect';
import { canvasPixel, createDocument, downloadFrom, fillNumber, layerIdByName, trackErrors } from './helpers';

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
});
test.afterEach(() => {
  expect(errors, 'console / page errors').toEqual([]);
});

async function addRect(page: Page) {
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-rect').click();
}

const time = (page: Page) => page.getByTestId('time-display');

test('colour + scale keyframes from the timeline dropdown animate the canvas and the GIF', async ({ page }) => {
  await createDocument(page, 300, 300);
  await addRect(page); // red 120×120 rect centred at (150,150)
  const id = await layerIdByName(page, 'Rectangle 1');

  // Expand the layer in the timeline and add a Fill colour keyframe at 0s.
  await page.getByTestId(`timeline-expand-${id}`).click();
  await expect(page.getByTestId(`timeline-fades-${id}`)).toBeVisible();
  await page.getByTestId(`timeline-add-prop-${id}`).selectOption('fill');
  const fillTrack = page.getByTestId(`timeline-track-${id}-fill`);
  await expect(fillTrack.getByTestId('keyframe')).toHaveCount(1);
  await expect(page.getByTestId('key-fill').first()).toHaveAttribute('data-state', 'on-key');

  // Jump to the last frame and change the colour → a second keyframe is created.
  await page.keyboard.press('End');
  await expect(time(page)).toHaveText(/^2\.93s/);
  await expect(page.getByTestId('key-fill').first()).toHaveAttribute('data-state', 'animated');
  await fillNumber(page.getByTestId('prop-fill-hex'), '#0000ff');
  await page.keyboard.press('Escape'); // leave the hex text field so playhead keys work
  await expect(fillTrack.getByTestId('keyframe')).toHaveCount(2);
  await expect.poll(() => canvasPixel(page, 150, 150)).toEqual([0, 0, 255, 255]);

  // Halfway the fill is a red→blue blend.
  await page.keyboard.press('Home');
  await expect.poll(() => canvasPixel(page, 150, 150)).toEqual([239, 68, 68, 255]);
  for (let i = 0; i < 22; i++) await page.keyboard.press('.');
  const [r, g, b] = await canvasPixel(page, 150, 150);
  expect(r).toBeGreaterThan(40);
  expect(r).toBeLessThan(220);
  expect(b).toBeGreaterThan(40);
  expect(b).toBeLessThan(230);
  expect(g).toBeLessThan(80);

  // Scale: diamond in the properties panel at 0s, then 50% at the end.
  await page.keyboard.press('Home');
  await page.getByTestId('key-scale').first().click();
  await page.keyboard.press('End');
  await fillNumber(page.getByTestId('prop-scale'), 50);
  await expect(page.getByTestId(`timeline-track-${id}-scale`).getByTestId('keyframe')).toHaveCount(2);
  // At the end the rect is half size: (100,100) is outside it now; at 0s it was inside.
  await expect.poll(() => canvasPixel(page, 100, 100)).toEqual([255, 255, 255, 255]);
  await page.keyboard.press('Home');
  await expect.poll(() => canvasPixel(page, 100, 100)).toEqual([239, 68, 68, 255]);

  // Select a keyframe, switch its easing to Hold, then delete it with the keyboard.
  await fillTrack.getByTestId('keyframe').first().click();
  await expect(page.getByTestId('keyframe-properties')).toBeVisible();
  await page.getByTestId('keyframe-easing').selectOption('hold');
  await page.keyboard.press('.'); // after a hold the colour doesn't change until the next keyframe
  await expect.poll(() => canvasPixel(page, 150, 150)).toEqual([239, 68, 68, 255]);
  await fillTrack.getByTestId('keyframe').last().click();
  await page.keyboard.press('Delete');
  await expect(fillTrack.getByTestId('keyframe')).toHaveCount(1);
  await expect(page.getByTestId('layer-item')).toHaveCount(1); // the layer itself survived

  // Double-click on the track adds a keyframe there.
  const box = (await fillTrack.boundingBox())!;
  await fillTrack.dblclick({ position: { x: box.width - 60, y: box.height / 2 } });
  await expect(fillTrack.getByTestId('keyframe')).toHaveCount(2);
  await fillTrack.getByTestId('keyframe').first().click();
  await page.screenshot({ path: 'test-results/screens/05-keyframes.png' });

  // Save → keyframes are in the project file.
  const saved = await downloadFrom(page, () => page.getByTestId('btn-save').click());
  const layer = JSON.parse(saved.bytes.toString()).document.layers[0];
  expect(layer.keyframes.fill).toHaveLength(2);
  expect(layer.keyframes.fill[0]).toMatchObject({ time: 0, value: '#ef4444', easing: 'hold' });
  expect(layer.keyframes.scale.map((k: { value: number }) => k.value)).toEqual([1, 0.5]);

  // Export → the scale animation produces distinct frames.
  await page.getByTestId('btn-export').click();
  const gif = await downloadFrom(page, () => page.getByTestId('export-start').click());
  const info = inspectGif(new Uint8Array(gif.bytes));
  expect(info.frameCount).toBe(45);
  expect(new Set(info.frames.map((f) => f.hash)).size).toBeGreaterThan(20);
});

test('dragging a keyframe and keyframed position follow the playhead on the canvas', async ({ page }) => {
  await createDocument(page, 300, 300);
  await addRect(page);
  const id = await layerIdByName(page, 'Rectangle 1');
  await page.getByTestId('key-x').first().click(); // X keyframe at 0s (x = 90)
  await page.keyboard.press('End');
  await fillNumber(page.getByTestId('prop-x'), 0);
  await page.getByTestId(`timeline-expand-${id}`).click();
  const track = page.getByTestId(`timeline-track-${id}-x`);
  const keys = track.getByTestId('keyframe');
  await expect(keys).toHaveCount(2);

  // Drag the last keyframe from ~2.93s to ~1.5s.
  const k = (await keys.last().boundingBox())!;
  const ruler = (await page.getByTestId('timeline-ruler').boundingBox())!;
  const pxPerSec = (ruler.width - 28) / 3;
  await page.mouse.move(k.x + k.width / 2, k.y + k.height / 2);
  await page.mouse.down();
  await page.mouse.move(k.x + k.width / 2 - pxPerSec * 0.7, k.y + k.height / 2, { steps: 5 });
  await page.mouse.move(k.x + k.width / 2 - pxPerSec * 1.43, k.y + k.height / 2, { steps: 5 });
  await page.mouse.up();
  const t = Number(await keys.last().getAttribute('data-time'));
  expect(t).toBeGreaterThan(1.3);
  expect(t).toBeLessThan(1.7);

  // After the last keyframe the value holds: x = 0, so (60,150) is red and (200,150) is white.
  await page.keyboard.press('End');
  await expect(page.getByTestId('prop-x')).toHaveValue('0');
  await expect.poll(() => canvasPixel(page, 60, 150)).toEqual([239, 68, 68, 255]);
  await expect.poll(() => canvasPixel(page, 200, 150)).toEqual([255, 255, 255, 255]);

  // Dragging the layer on the canvas at this frame updates that keyframe, not the static x.
  const canvas = (await page.getByTestId('stage-canvas').boundingBox())!;
  const s = canvas.width / 300;
  await page.mouse.move(canvas.x + 60 * s, canvas.y + 150 * s);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 80 * s, canvas.y + 150 * s, { steps: 4 });
  await page.mouse.move(canvas.x + 100 * s, canvas.y + 150 * s, { steps: 4 });
  await page.mouse.up();
  const x = Number(await keys.last().getAttribute('data-value'));
  expect(x).toBeGreaterThan(30);
  expect(Number(await keys.first().getAttribute('data-value'))).toBe(90);
});

test('fade in/out stacks on top of Blink; presets offer scale+fade, not fade in/out', async ({ page }) => {
  await createDocument(page, 200, 200);
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-circle').click();
  const id = await layerIdByName(page, 'Circle 1');

  await expect(page.getByTestId('preset-fadeIn')).toHaveCount(0);
  await expect(page.getByTestId('preset-fadeOut')).toHaveCount(0);
  await expect(page.getByTestId('preset-scaleUpFade')).toBeVisible();
  await expect(page.getByTestId('preset-scaleDownFade')).toBeVisible();

  await page.getByTestId('preset-blink').click();
  await fillNumber(page.getByTestId('prop-fade-in'), 1);
  await fillNumber(page.getByTestId('prop-fade-out'), 0.5);
  await expect(page.getByTestId(`timeline-bar-${id}`).getByTestId('bar-fade-in')).toBeVisible();
  await expect(page.getByTestId(`timeline-bar-${id}`).getByTestId('bar-fade-out')).toBeVisible();

  // Frame 0: fully faded out even though Blink is in its "on" phase.
  await expect.poll(() => canvasPixel(page, 100, 100)).toEqual([255, 255, 255, 255]);
  // ~0.13s: Blink on, fade ≈13% → a pale pink, neither white nor full red.
  await page.keyboard.press('Escape'); // deselect → arrow keys step frames
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const [r, g] = await canvasPixel(page, 100, 100);
  expect(r).toBeGreaterThan(240);
  expect(g).toBeLessThan(250);
  expect(g).toBeGreaterThan(150);

  // The fades are also editable from the expanded timeline row, and they're saved.
  await page.getByTestId(`timeline-expand-${id}`).click();
  await fillNumber(page.getByTestId(`timeline-fade-in-${id}`), 0.5);
  const saved = await downloadFrom(page, () => page.getByTestId('btn-save').click());
  const layer = JSON.parse(saved.bytes.toString()).document.layers[0];
  expect(layer).toMatchObject({ fadeIn: 0.5, fadeOut: 0.5 });
  expect(layer.animation.preset).toBe('blink');

  // Scale Up + Fade can be chosen on its own.
  await page.getByTestId('layer-item').first().click();
  await page.getByTestId('preset-scaleUpFade').click();
  await expect(page.getByTestId('preset-scaleUpFade')).toHaveAttribute('aria-pressed', 'true');
});
