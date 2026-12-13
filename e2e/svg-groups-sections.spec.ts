import { expect, test, type Page } from '@playwright/test';
import { canvasGeometry, canvasPixel, createDocument, fillNumber, layerItem, SECTIONS, trackErrors } from './helpers';

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
});
test.afterEach(() => {
  expect(errors, 'console / page errors').toEqual([]);
});

// 100×100 viewport → fitted to 400px on a 500px canvas (×4, offset 50).
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient>
  </defs>
  <rect id="banner" x="0" y="0" width="100" height="40" fill="url(#g)"/>
  <g transform="translate(70 70)"><circle r="20" fill="#00aa00"/></g>
  <path id="frame" d="M5 55h30v40h-30zM12 62h16v26h-16z" fill="#ffaa00" fill-rule="evenodd"/>
</svg>`;

async function uploadSvg(page: Page, name: string, svg: string) {
  await page.getByTestId('input-image').setInputFiles({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
}

const close = (a: number[], b: number[], tol = 40) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol);

async function addRect(page: Page, x: number, y: number, w: number, h: number) {
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-rect').click();
  await fillNumber(page.getByTestId('prop-w'), w);
  await fillNumber(page.getByTestId('prop-h'), h);
  await fillNumber(page.getByTestId('prop-x'), x);
  await fillNumber(page.getByTestId('prop-y'), y);
}

test('SVG upload becomes a group of editable shapes that render like the original', async ({ page }) => {
  await createDocument(page, 500, 500);
  await uploadSvg(page, 'logo.svg', LOGO_SVG);

  await expect(page.getByTestId('toast-success').filter({ hasText: 'logo' })).toContainText('3 editable layers');
  const group = page.locator('[data-testid="group-item"][data-group-name="logo"]');
  await expect(group).toBeVisible();
  await expect(group).toHaveAttribute('data-selected', 'true');
  const groupId = await group.getAttribute('data-group-id');
  await expect(page.locator(`[data-testid="layer-item"][data-group-id="${groupId}"]`)).toHaveCount(3);
  await expect(layerItem(page, 'banner')).toBeVisible();
  await expect(layerItem(page, 'Circle 1')).toBeVisible();
  // The whole import is selected and scalable as one.
  await expect(page.getByTestId('group-bounds')).toBeVisible();

  // Gradient: red on the left, blue on the right.
  expect(close(await canvasPixel(page, 58, 130), [255, 0, 0], 60)).toBe(true);
  expect(close(await canvasPixel(page, 442, 130), [0, 0, 255], 60)).toBe(true);
  // Circle centre (50 + 70×4, 50 + 70×4).
  expect(close(await canvasPixel(page, 330, 330), [0, 170, 0])).toBe(true);
  // Even-odd frame: orange ring with a see-through hole (white background).
  expect(close(await canvasPixel(page, 80, 350), [255, 170, 0])).toBe(true);
  expect(close(await canvasPixel(page, 130, 350), [255, 255, 255], 10)).toBe(true);

  // Every piece is a real shape layer: fill, gradient and outline are editable.
  await layerItem(page, 'frame').click();
  await expect(page.getByTestId('prop-shape-kind')).toHaveValue('path');
  await expect(page.getByTestId('prop-fill-rule')).toBeChecked();
  await page.getByTestId('prop-fill-rule').uncheck();
  // Non-zero fill closes the hole.
  await expect.poll(async () => close(await canvasPixel(page, 130, 350), [255, 170, 0])).toBe(true);
  await layerItem(page, 'banner').click();
  await expect(page.getByTestId('fill-type-linear')).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: 'test-results/screens/08-svg-import.png' });
});

test('an SVG without drawable shapes falls back to an image layer', async ({ page }) => {
  await createDocument(page, 300, 300);
  await uploadSvg(page, 'photo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><image href="data:image/png;base64,iVBORw0KGgo=" width="40" height="40"/></svg>');
  await expect(page.getByTestId('toast-info')).toContainText('added it as an image');
  await expect(page.getByTestId('layer-item')).toHaveCount(1);
  await expect(page.getByTestId('group-item')).toHaveCount(0);
});

test('group, select, move, hide, fold and ungroup layers', async ({ page }) => {
  await createDocument(page, 400, 400);
  await addRect(page, 40, 40, 80, 80);
  await addRect(page, 200, 200, 80, 80);
  await addRect(page, 300, 40, 60, 60);

  // Select two rectangles in the panel and press Ctrl+G.
  await layerItem(page, 'Rectangle 1').click();
  await layerItem(page, 'Rectangle 2').click({ modifiers: ['Control'] });
  await page.keyboard.press('Control+g');
  const group = page.getByTestId('group-item');
  await expect(group).toHaveCount(1);
  await expect(group).toHaveAttribute('data-group-name', 'Group 1');
  await expect(page.getByTestId('group-name-input')).toHaveValue('Group 1');

  // Clicking one member on the canvas selects the whole group…
  await page.keyboard.press('Escape');
  const geo = await canvasGeometry(page);
  const p1 = geo.toScreen(80, 80);
  await page.mouse.click(p1.x, p1.y);
  await expect(group).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('group-bounds')).toBeVisible();

  // …and dragging moves both.
  await page.mouse.move(p1.x, p1.y);
  await page.mouse.down();
  await page.mouse.move(p1.x + 20 * geo.scale, p1.y + 10 * geo.scale, { steps: 5 });
  await page.mouse.up();
  await layerItem(page, 'Rectangle 2').click();
  await expect(page.getByTestId('prop-x')).toHaveValue('220');
  await expect(page.getByTestId('prop-y')).toHaveValue('210');
  await expect(page.getByTestId('layer-group-note')).toContainText('Group 1');

  // Double-click picks a single member out of the group.
  const p2 = geo.toScreen(100, 90);
  await page.mouse.click(p2.x, p2.y);
  await expect(group).toHaveAttribute('data-selected', 'true');
  await page.mouse.dblclick(p2.x, p2.y);
  await expect(group).toHaveAttribute('data-selected', 'partial');
  await expect(page.getByTestId('prop-name')).toHaveValue('Rectangle 1');

  // Hiding the group hides every member; folding hides the rows.
  await group.getByTestId('group-visibility').click();
  await expect(layerItem(page, 'Rectangle 1')).toHaveClass(/opacity-50/);
  await expect(layerItem(page, 'Rectangle 2')).toHaveClass(/opacity-50/);
  await group.getByTestId('group-visibility').click();
  await group.getByTestId('group-collapse').click();
  await expect(layerItem(page, 'Rectangle 1')).toHaveCount(0);
  await group.getByTestId('group-collapse').click();
  await expect(layerItem(page, 'Rectangle 1')).toBeVisible();

  // Rename by double-click.
  await group.getByTestId('group-name').dblclick();
  await page.getByTestId('group-rename-input').fill('Pair');
  await page.getByTestId('group-rename-input').press('Enter');
  await expect(group).toHaveAttribute('data-group-name', 'Pair');

  // Drag the loose rectangle into the group.
  await layerItem(page, 'Rectangle 3').dragTo(layerItem(page, 'Rectangle 1'), { targetPosition: { x: 40, y: 30 } });
  const gid = await group.getAttribute('data-group-id');
  await expect(layerItem(page, 'Rectangle 3')).toHaveAttribute('data-group-id', gid!);
  await expect(group.locator('span', { hasText: /^3$/ })).toBeVisible();

  // Ungroup from the header; undo brings the group back.
  await group.getByTestId('group-ungroup').click();
  await expect(page.getByTestId('group-item')).toHaveCount(0);
  await expect(layerItem(page, 'Rectangle 3')).toHaveAttribute('data-group-id', '');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('group-item')).toHaveCount(1);

  // Ctrl+Shift+G ungroups the selection.
  await group.click();
  await page.keyboard.press('Control+Shift+g');
  await expect(page.getByTestId('group-item')).toHaveCount(0);
});

test('duplicating and copy/pasting a whole group makes a new group', async ({ page }) => {
  await createDocument(page, 400, 400);
  await addRect(page, 40, 40, 60, 60);
  await addRect(page, 140, 40, 60, 60);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+g');
  await expect(page.getByTestId('group-item')).toHaveCount(1);
  await page.keyboard.press('Control+d');
  await expect(page.getByTestId('group-item')).toHaveCount(2);
  await expect(page.locator('[data-testid="group-item"][data-group-name="Group 1 copy"]')).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(page.getByTestId('group-item')).toHaveCount(3);
  await expect(page.getByTestId('layer-item')).toHaveCount(6);
});

test('section toggles: Layers + Properties by default, others on demand, remembered', async ({ page }) => {
  await createDocument(page, 300, 300, 'color', true);
  const pressed = async (id: string) => page.getByTestId(`section-toggle-${id}`).getAttribute('aria-pressed');
  expect(await Promise.all(SECTIONS.map(pressed))).toEqual(['true', 'true', 'false', 'false', 'false']);

  await addRect(page, 20, 20, 50, 50);
  await expect(page.getByTestId('layer-properties')).toBeVisible();
  await expect(page.getByTestId('shape-properties')).toBeVisible();
  await expect(page.getByTestId('mask-properties')).toHaveCount(0);
  await expect(page.getByTestId('timing-properties')).toHaveCount(0);
  await expect(page.getByTestId('animation-properties')).toHaveCount(0);

  await page.getByTestId('section-toggle-animation').click();
  await expect(page.getByTestId('animation-properties')).toBeVisible();
  await page.getByTestId('section-toggle-properties').click();
  await expect(page.getByTestId('layer-properties')).toHaveCount(0);
  await expect(page.getByTestId('animation-properties')).toBeVisible();
  await page.getByTestId('section-toggle-layers').click();
  await expect(page.getByTestId('layers-panel')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/09-sections.png' });

  // Remembered across reloads.
  await page.reload();
  await page.getByTestId('new-doc-cancel').click();
  expect(await Promise.all(SECTIONS.map(pressed))).toEqual(['false', 'false', 'false', 'false', 'true']);
  await page.getByTestId('section-toggle-animation').click();
  await expect(page.getByTestId('sections-all-hidden')).toBeVisible();
  await page.getByTestId('section-toggle-layers').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
});
