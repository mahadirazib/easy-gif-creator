import { expect, test, type Page } from '@playwright/test';
import { canvasGeometry, createDocument, fillNumber, layerItem, trackErrors } from './helpers';

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
});
test.afterEach(() => {
  expect(errors, 'console / page errors').toEqual([]);
});

const num = async (page: Page, testId: string) => Number(await page.getByTestId(testId).inputValue());

async function addRect(page: Page, x: number, y: number, w: number, h: number) {
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-rect').click();
  await fillNumber(page.getByTestId('prop-w'), w);
  await fillNumber(page.getByTestId('prop-h'), h);
  await fillNumber(page.getByTestId('prop-x'), x);
  await fillNumber(page.getByTestId('prop-y'), y);
}

/** Drags a handle by (dx, dy) document px, optionally with modifier keys held the whole time. */
async function dragHandle(page: Page, testId: string, dx: number, dy: number, keys: string[] = []) {
  const geo = await canvasGeometry(page);
  const h = (await page.getByTestId(testId).boundingBox())!;
  const x = h.x + h.width / 2;
  const y = h.y + h.height / 2;
  for (const k of keys) await page.keyboard.down(k);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx * geo.scale * 0.5, y + dy * geo.scale * 0.5, { steps: 4 });
  await page.mouse.move(x + dx * geo.scale, y + dy * geo.scale, { steps: 4 });
  await page.mouse.up();
  for (const k of keys.slice().reverse()) await page.keyboard.up(k);
}

async function geometry(page: Page, name: string) {
  await layerItem(page, name).click();
  return { x: await num(page, 'prop-x'), y: await num(page, 'prop-y'), w: await num(page, 'prop-w'), h: await num(page, 'prop-h') };
}

const near = (a: number, b: number, tol = 1.5) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThanOrEqual(tol);

test('Alt resizes from the centre; Shift+Alt keeps the ratio too', async ({ page }) => {
  await createDocument(page, 400, 400);
  await addRect(page, 100, 150, 200, 100); // centre (200,200)

  // Alt + east handle: +40px → grows 40 on both sides.
  await dragHandle(page, 'handle-e', 40, 0, ['Alt']);
  await expect.poll(() => num(page, 'prop-w')).toBeCloseTo(280, 0);
  near(await num(page, 'prop-x'), 60);
  near(await num(page, 'prop-h'), 100);

  // Alt + corner inward: shrinks both ways, centre fixed.
  await dragHandle(page, 'handle-se', -40, -20, ['Alt']);
  await expect.poll(() => num(page, 'prop-w')).toBeCloseTo(200, 0);
  near(await num(page, 'prop-h'), 60);
  near((await num(page, 'prop-x')) + (await num(page, 'prop-w')) / 2, 200);
  near((await num(page, 'prop-y')) + (await num(page, 'prop-h')) / 2, 200);

  // Shift + Alt + corner: proportional (200:60) and still centred.
  await dragHandle(page, 'handle-se', 50, 0, ['Shift', 'Alt']);
  await expect.poll(() => num(page, 'prop-w')).toBeCloseTo(300, 0);
  near((await num(page, 'prop-w')) / (await num(page, 'prop-h')), 200 / 60, 0.05);
  near((await num(page, 'prop-x')) + (await num(page, 'prop-w')) / 2, 200);
  near((await num(page, 'prop-y')) + (await num(page, 'prop-h')) / 2, 200);

  // Without modifiers the opposite corner stays put (unchanged behaviour).
  const before = { x: await num(page, 'prop-x'), y: await num(page, 'prop-y') };
  await dragHandle(page, 'handle-se', 20, 20);
  await expect.poll(() => num(page, 'prop-x')).toBe(before.x);
  near(await num(page, 'prop-y'), before.y);

  // One undo per drag.
  await page.keyboard.press('Control+z');
  await expect.poll(() => num(page, 'prop-w')).toBeCloseTo(300, 0);
});

test('pressing Alt mid-drag switches to centre resizing without moving the mouse', async ({ page }) => {
  await createDocument(page, 400, 400);
  await addRect(page, 100, 150, 200, 100);
  const geo = await canvasGeometry(page);
  const h = (await page.getByTestId('handle-e').boundingBox())!;
  const x = h.x + h.width / 2;
  const y = h.y + h.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50 * geo.scale, y, { steps: 5 });
  await expect.poll(() => num(page, 'prop-w')).toBeCloseTo(250, 0);
  await expect(page.getByTestId('prop-x')).toHaveValue('100');
  await page.keyboard.down('Alt');
  await expect.poll(() => num(page, 'prop-w')).toBeCloseTo(300, 0); // +50 on each side now
  near(await num(page, 'prop-x'), 50);
  await page.keyboard.up('Alt');
  await expect.poll(() => num(page, 'prop-w')).toBeCloseTo(250, 0);
  await page.mouse.up();
  await expect(page.getByTestId('prop-x')).toHaveValue('100');
});

test('multi-selection scales together from the group box (corner, Alt, Shift+Alt, edge), one undo step', async ({ page }) => {
  await createDocument(page, 600, 600);
  await addRect(page, 100, 100, 100, 100);
  await addRect(page, 300, 200, 50, 50);
  // Group bounds: (100,100) → (350,250), 250×150.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+a');
  const group = page.getByTestId('group-bounds');
  await expect(group).toBeVisible();
  await expect(page.getByTestId('handle-se')).toHaveCount(0); // per-layer handles hidden in multi-select
  await expect(group).toHaveAttribute('data-width', '250');
  await page.screenshot({ path: 'test-results/screens/07-group-scale.png' });

  // Corner drag +125,+75 → everything ×1.5, anchored at the top-left.
  await dragHandle(page, 'group-handle-se', 125, 75);
  await expect.poll(async () => Number(await group.getAttribute('data-width'))).toBeCloseTo(375, 0);
  const a = await geometry(page, 'Rectangle 1');
  near(a.x, 100);
  near(a.w, 150);
  near(a.h, 150);
  const b = await geometry(page, 'Rectangle 2');
  near(b.x, 100 + 200 * 1.5);
  near(b.y, 100 + 100 * 1.5);
  near(b.w, 75);

  // Undo restores both layers in one step.
  await page.keyboard.press('Control+z');
  near((await geometry(page, 'Rectangle 1')).w, 100);
  near((await geometry(page, 'Rectangle 2')).x, 300);

  // Alt: shrink the whole group around its centre (225,175).
  await page.keyboard.press('Control+a');
  await dragHandle(page, 'group-handle-e', -62.5, 0, ['Alt']); // half-width 125 → 62.5: width ×0.5
  await expect.poll(async () => Number(await group.getAttribute('data-width'))).toBeCloseTo(125, 0);
  near(Number(await group.getAttribute('data-x')) + Number(await group.getAttribute('data-width')) / 2, 225);
  near(Number(await group.getAttribute('data-height')), 150); // edge drag: only x scales
  near((await geometry(page, 'Rectangle 1')).w, 50);
  near((await geometry(page, 'Rectangle 1')).h, 100);

  // Shift+Alt corner: proportional around the centre.
  await page.keyboard.press('Control+a');
  const w0 = Number(await group.getAttribute('data-width'));
  const h0 = Number(await group.getAttribute('data-height'));
  const cx0 = Number(await group.getAttribute('data-x')) + w0 / 2;
  await dragHandle(page, 'group-handle-se', w0 / 2, 0, ['Shift', 'Alt']); // east edge moves w0/2 → ×2
  await expect.poll(async () => Number(await group.getAttribute('data-width'))).toBeCloseTo(w0 * 2, 0);
  near(Number(await group.getAttribute('data-height')), h0 * 2);
  near(Number(await group.getAttribute('data-x')) + w0, cx0);
});

test('group scaling works for mixed text + shape selections (proportional by default)', async ({ page }) => {
  await createDocument(page, 500, 500);
  await addRect(page, 50, 50, 100, 100);
  await page.getByTestId('tool-text').click();
  const geo = await canvasGeometry(page);
  const p = geo.toScreen(300, 300);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.type('Hello');
  await page.keyboard.press('Escape');
  const size0 = await num(page, 'prop-font-size');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+a');
  const group = page.getByTestId('group-bounds');
  const w0 = Number(await group.getAttribute('data-width'));
  const h0 = Number(await group.getAttribute('data-height'));
  await dragHandle(page, 'group-handle-se', w0, 0); // pull right only: ratio is kept because text is included
  await expect.poll(async () => Number(await group.getAttribute('data-width'))).toBeGreaterThan(w0 * 1.8);
  near(Number(await group.getAttribute('data-height')) / h0, Number(await group.getAttribute('data-width')) / w0, 0.08);
  await layerItem(page, 'Text 1').click();
  expect(await num(page, 'prop-font-size')).toBeGreaterThan(size0 * 1.8);
  near((await geometry(page, 'Rectangle 1')).w, (await geometry(page, 'Rectangle 1')).h, 0.5);
});
