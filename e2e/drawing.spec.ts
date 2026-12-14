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

test('pen: edit the points of a drawing (move, add, remove, convert, delete), Illustrator-style', async ({ page }) => {
  await createDocument(page, 400, 300);
  await page.getByTestId('tool-pen').click();
  await page.getByTestId('pen-color-hex').fill('#ff0000');
  await fillNumber(page.getByTestId('pen-width'), 8);
  // No smoothing: a V drawn by hand becomes three corner points.
  await page.getByTestId('pen-smoothing').focus();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('pen-edit-points')).toBeDisabled();

  const g = await canvasGeometry(page);
  const drawV = async () => {
    const a = g.toScreen(60, 100);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 28; i++) {
      const x = 60 + i * 10;
      const y = x <= 200 ? 100 + (x - 60) * (100 / 140) : 200 - (x - 200) * (100 / 140);
      const p = g.toScreen(x, y);
      await page.mouse.move(p.x, p.y);
    }
    await page.mouse.up();
  };
  await drawV();
  await expect(layerItem(page, 'Drawing 1')).toBeVisible();

  // "Edit points" right after drawing.
  await page.getByTestId('pen-edit-points').click();
  await expect(page.getByTestId('path-edit-bar')).toBeVisible();
  await expect(page.getByTestId('pen-options')).toBeHidden();
  const nodes = page.getByTestId('path-node');
  await expect(nodes).toHaveCount(3);
  const centre = async (i: number) => {
    const b = (await nodes.nth(i).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  // Drag the bottom point down: the V gets deeper, and the other points stay put.
  const left = await centre(0);
  const mid = await centre(1);
  expect(isRed(await canvasPixel(page, 200, 199))).toBe(true);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  const to = g.toScreen(200, 260);
  await page.mouse.move((mid.x + to.x) / 2, (mid.y + to.y) / 2);
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  expect(isRed(await canvasPixel(page, 200, 257))).toBe(true);
  expect(isWhite(await canvasPixel(page, 200, 199))).toBe(true);
  const leftAfter = await centre(0);
  expect(Math.abs(leftAfter.x - left.x)).toBeLessThan(1.5);
  expect(Math.abs(leftAfter.y - left.y)).toBeLessThan(1.5);
  // One undo step puts it back.
  await page.keyboard.press('Control+z');
  expect(isRed(await canvasPixel(page, 200, 199))).toBe(true);
  await expect(page.getByTestId('path-edit-bar')).toBeVisible();

  // + : click a side to add a point there.
  await page.keyboard.press('+');
  await expect(page.getByTestId('path-mode-add')).toHaveAttribute('aria-pressed', 'true');
  const a0 = await centre(0);
  const a1 = await centre(1);
  await page.mouse.click((a0.x + a1.x) / 2, (a0.y + a1.y) / 2);
  await expect(nodes).toHaveCount(4);

  // − : click a point to remove it (the line stays joined).
  await page.keyboard.press('-');
  const added = await centre(1);
  await page.mouse.click(added.x, added.y);
  await expect(nodes).toHaveCount(3);

  // Shift+C: click a corner to make it smooth (handles appear).
  await page.keyboard.press('Shift+C');
  const corner = await centre(1);
  await page.mouse.click(corner.x, corner.y);
  await expect(page.getByTestId('path-handle')).toHaveCount(2);

  // A: select a point, Delete removes it (the path opens there; the layer stays).
  await page.keyboard.press('a');
  const end = await centre(2);
  await page.mouse.click(end.x, end.y);
  await expect(nodes.nth(2)).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('Delete');
  await expect(nodes).toHaveCount(2);
  await expect(layerItem(page, 'Drawing 1')).toBeVisible();

  // Enter finishes; double-click edits again; Esc steps out.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('path-edit-bar')).toBeHidden();
  await expect(page.getByTestId('handle-se')).toBeVisible();
  const n0 = g.toScreen(60, 100);
  await page.mouse.dblclick(n0.x + 2, n0.y + 1);
  await expect(page.getByTestId('path-edit-bar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('path-edit-bar')).toBeHidden();
  // The Properties button and the A key also start editing.
  await page.getByTestId('prop-edit-points').click();
  await expect(page.getByTestId('path-edit-bar')).toBeVisible();
  await page.getByTestId('path-edit-done').click();
  await expect(page.getByTestId('path-edit-bar')).toBeHidden();
  await page.keyboard.press('a');
  await expect(page.getByTestId('path-edit-bar')).toBeVisible();
});
