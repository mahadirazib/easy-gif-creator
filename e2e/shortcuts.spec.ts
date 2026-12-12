import { expect, test, type Page } from '@playwright/test';
import { createDocument, downloadFrom, fillNumber, trackErrors } from './helpers';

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
const playBtn = (page: Page) => page.getByTestId('btn-play');

test('Space toggles playback exactly once even when a button has focus', async ({ page }) => {
  await createDocument(page, 200, 200);
  await playBtn(page).click(); // focus stays on the Play button
  await expect(playBtn(page)).toHaveText(/Pause/);
  await page.keyboard.press('Space');
  await expect(playBtn(page)).toHaveText(/Play/);
  await page.waitForTimeout(150);
  await expect(playBtn(page)).toHaveText(/Play/); // no delayed native "click" re-toggled it
  await page.keyboard.press('Space');
  await expect(playBtn(page)).toHaveText(/Pause/);
  await page.keyboard.press('Space');

  // A focused toolbar/icon button doesn't get re-clicked by Space either.
  await addRect(page);
  await page.getByTestId('layer-item').first().hover();
  await page.getByTestId('layer-duplicate').first().click();
  await expect(page.getByTestId('layer-item')).toHaveCount(2);
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('layer-item')).toHaveCount(2);
});

test('shortcuts still work after using a dropdown, but not inside sliders/text fields', async ({ page }) => {
  await createDocument(page, 300, 300);
  await addRect(page);
  // Pick from a <select>: focus stays on it, yet Delete / Ctrl+Z still work.
  await page.getByTestId('preset-pulse').click();
  await page.getByTestId('anim-easing').focus();
  await page.getByTestId('anim-easing').selectOption('linear');
  await expect(page.getByTestId('anim-easing')).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('layer-item')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('layer-item')).toHaveCount(1);

  // Arrow keys on a focused slider move the slider only — the layer isn't nudged.
  await page.getByTestId('layer-item').first().click();
  const x = await page.getByTestId('prop-x').inputValue();
  await page.getByTestId('anim-intensity').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('prop-x')).toHaveValue(x);

  // In a text field, letters type; Ctrl+S still saves; Escape leaves the field.
  await page.getByTestId('prop-name').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' vts');
  await expect(page.getByTestId('prop-name')).toHaveValue('Rectangle 1 vts');
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
  const saved = await downloadFrom(page, () => page.keyboard.press('Control+s'));
  expect(saved.download.suggestedFilename()).toMatch(/\.json$/);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prop-name')).not.toBeFocused();
  await page.keyboard.press('t');
  await expect(page.getByTestId('tool-text')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('v');
});

test('copy / cut / paste, tool keys, frame keys and zoom keys', async ({ page }) => {
  await createDocument(page, 300, 300);
  await addRect(page);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(page.getByTestId('layer-item')).toHaveCount(2);
  await expect(page.getByTestId('prop-x')).toHaveValue('106'); // pasted 16px offset from 90
  await page.keyboard.press('Control+v');
  await expect(page.getByTestId('layer-item')).toHaveCount(3);
  await expect(page.getByTestId('prop-x')).toHaveValue('122');
  await page.keyboard.press('Control+z'); // one paste = one undo step
  await expect(page.getByTestId('layer-item')).toHaveCount(2);
  await page.getByTestId('layer-item').first().click();
  await page.keyboard.press('Control+x');
  await expect(page.getByTestId('layer-item')).toHaveCount(1);
  await page.keyboard.press('Control+v');
  await expect(page.getByTestId('layer-item')).toHaveCount(2);

  // Frame navigation.
  await page.keyboard.press('Escape'); // deselect → arrows step frames
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('time-display')).toHaveText(/^0\.07s/);
  await page.keyboard.press('Shift+.');
  await expect(page.getByTestId('frame-display')).toHaveText('frame 12/45');
  await page.keyboard.press('End');
  await expect(page.getByTestId('frame-display')).toHaveText('frame 45/45');
  await page.keyboard.press('Home');
  await expect(page.getByTestId('frame-display')).toHaveText('frame 1/45');

  // Tools and dialogs.
  await page.keyboard.press('s');
  await expect(page.getByTestId('tool-shapes')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('b');
  await expect(page.getByTestId('background-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+e');
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // Zoom.
  const fit = await page.getByTestId('zoom-level').textContent();
  await page.keyboard.press('Control+1');
  await expect(page.getByTestId('zoom-level')).toHaveText('100%');
  await page.keyboard.press('Control+=');
  await expect(page.getByTestId('zoom-level')).toHaveText('125%');
  await page.keyboard.press('Control+0');
  await expect(page.getByTestId('zoom-level')).toHaveText(fit!);

  // Z-order keys.
  await page.getByTestId('layer-item').last().click(); // bottom layer
  const bottom = await page.getByTestId('layer-item').last().getAttribute('data-layer-id');
  await page.keyboard.press('Control+Shift+]');
  await expect(page.getByTestId('layer-item').first()).toHaveAttribute('data-layer-id', bottom!);

  // Fill a NumberField and confirm typing digits there doesn't trigger shortcuts.
  await fillNumber(page.getByTestId('prop-y'), 12);
  await expect(page.getByTestId('prop-y')).toHaveValue('12');
});
