import { expect, test } from '@playwright/test';
import { canvasGeometry, canvasPixel, createDocument, fillNumber, layerItem, trackErrors } from './helpers';

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
});
test.afterEach(() => {
  expect(errors, 'console / page errors').toEqual([]);
});

const isRed = ([r, g, b]: number[]) => r > 200 && g < 80 && b < 80;
const isWhite = ([r, g, b]: number[]) => r > 240 && g > 240 && b > 240;

test('pen: draws freehand strokes as outline layers, one undo step each', async ({ page }) => {
  await createDocument(page, 400, 300);
  await page.getByTestId('tool-pen').click();
  await expect(page.getByTestId('pen-options')).toBeVisible();
  await page.getByTestId('pen-color-hex').fill('#ff0000');
  await fillNumber(page.getByTestId('pen-width'), 12);

  const g = await canvasGeometry(page);
  const stroke = async (y: number) => {
    const a = g.toScreen(60, y);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 20; i++) {
      const p = g.toScreen(60 + i * 14, y + Math.sin(i / 3) * 20);
      await page.mouse.move(p.x, p.y);
    }
    await expect(page.getByTestId('pen-preview')).toBeVisible();
    await page.mouse.up();
  };
  await stroke(100);
  await expect(layerItem(page, 'Drawing 1')).toBeVisible();
  await expect(page.getByTestId('pen-preview')).toHaveCount(0);
  // The stroke is on the canvas in the pen colour (its start point), and the pen is still active.
  expect(isRed(await canvasPixel(page, 62, 100))).toBe(true);
  await expect(page.getByTestId('pen-options')).toBeVisible();

  await stroke(220);
  await expect(layerItem(page, 'Drawing 2')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(layerItem(page, 'Drawing 2')).toHaveCount(0);
  await expect(layerItem(page, 'Drawing 1')).toBeVisible();

  // The drawing is an editable path with an outline only.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pen-options')).toBeHidden();
  await layerItem(page, 'Drawing 1').click();
  await expect(page.getByTestId('prop-no-fill')).toBeChecked();
  await expect(page.getByTestId('prop-stroke-width')).toHaveValue('12');
});

test('line drawing: draw on reveals the outline and fill over time, staggered for several shapes', async ({ page }) => {
  await createDocument(page, 400, 300);
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-rect').click();
  const section = page.getByTestId('line-drawing');
  await expect(section).toBeVisible();
  await fillNumber(page.getByTestId('draw-duration'), 2);
  await page.getByTestId('draw-preset-drawOn').click();

  // Filled shape: it gets an outline in its fill colour, and the fill appears with the line.
  await expect(page.getByTestId('prop-stroke-enabled')).toBeChecked();
  await expect(page.getByTestId('prop-draw-fill')).toBeChecked();
  await expect(page.getByText('Draw end').first()).toBeVisible();

  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('Home');
  expect(isWhite(await canvasPixel(page, 200, 150))).toBe(true);
  await page.keyboard.press('End');
  const end = await canvasPixel(page, 200, 150);
  expect(end[0]).toBeGreaterThan(200);
  expect(end[1]).toBeLessThan(120);

  // Clear puts the static outline back.
  await layerItem(page, 'Rectangle 1').click();
  await page.getByTestId('draw-preset-none').click();
  await page.keyboard.press('Home');
  expect(isWhite(await canvasPixel(page, 200, 150))).toBe(false);

  // Several shapes: one click animates them all, each starting a little later.
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-circle').click();
  await page.keyboard.press('Control+a');
  await expect(page.getByTestId('line-drawing')).toContainText('2 shapes');
  await fillNumber(page.getByTestId('draw-stagger'), 0.5);
  await page.getByTestId('draw-preset-drawOn').click();
  await layerItem(page, 'Circle 1').click();
  await expect(page.getByTestId('prop-stroke-enabled')).toBeChecked();
  await expect(page.getByTestId('prop-draw-fill')).toBeChecked();
});
