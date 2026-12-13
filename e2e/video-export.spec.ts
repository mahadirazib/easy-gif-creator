import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { inspectVideo } from '../src/lib/isoMuxer';
import { createDocument, downloadFrom, fillNumber, trackErrors } from './helpers';

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
});
test.afterEach(() => {
  expect(errors, 'console / page errors').toEqual([]);
});

/** A red circle in the middle of the canvas, moving right with keyframes. */
async function setup(page: Page, w: number, h: number, bg: 'color' | 'transparent') {
  await createDocument(page, w, h, bg);
  await page.getByTestId('tool-shapes').click();
  await page.getByTestId('shape-circle').click();
  await fillNumber(page.getByTestId('prop-w'), 60);
  await fillNumber(page.getByTestId('prop-h'), 60);
  await fillNumber(page.getByTestId('prop-x'), w / 2 - 30);
  await fillNumber(page.getByTestId('prop-y'), h / 2 - 30);
  await page.getByTestId('preset-pulse').click();
}

test('the header button says Export and the dialog offers GIF, MP4 and transparent MOV', async ({ page }) => {
  await setup(page, 200, 150, 'color');
  await expect(page.getByTestId('btn-export')).toHaveText('Export');
  await page.getByTestId('btn-export').click();
  await expect(page.getByTestId('export-format-gif')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('export-ext')).toHaveText('.gif');
  await expect(page.getByTestId('export-loop')).toBeVisible();

  await page.getByTestId('export-format-mov').click();
  await expect(page.getByTestId('export-ext')).toHaveText('.mov');
  await expect(page.getByTestId('export-loop')).toHaveCount(0);
  await expect(page.getByTestId('export-start')).toHaveText('Export MOV');

  await page.getByTestId('export-format-mp4').click();
  await expect(page.getByTestId('export-ext')).toHaveText('.mp4');
  await expect(page.getByTestId('export-video-quality')).toBeVisible();
});

test('MOV export keeps transparency (PNG frames with alpha) and the exact frame count', async ({ page }) => {
  await setup(page, 200, 150, 'transparent');
  await page.getByTestId('btn-export').click();
  await page.getByTestId('export-format-mov').click();
  await page.getByTestId('export-fps').selectOption('10');
  await page.getByTestId('export-filename').fill('badge');
  const mov = await downloadFrom(page, () => page.getByTestId('export-start').click());
  expect(mov.download.suggestedFilename()).toBe('badge.mov');
  await expect(page.getByTestId('export-result')).toBeVisible();

  // Kept for manual checks (e.g. `ffprobe test-results/exports/badge.mov`).
  mkdirSync('test-results/exports', { recursive: true });
  writeFileSync('test-results/exports/badge.mov', mov.bytes);
  const info = inspectVideo(new Uint8Array(mov.bytes));
  expect(info).toMatchObject({ brand: 'qt  ', codec: 'png ', width: 200, height: 150, sampleCount: 30 });
  expect(info.duration / info.timescale).toBeCloseTo(3, 5);

  // Decode the first frame: corners transparent, circle centre opaque red.
  const px = await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    return { corner: at(2, 2), centre: at(100, 75) };
  }, Buffer.from(info.samples[0]).toString('base64'));
  expect(px.corner[3]).toBe(0);
  expect(px.centre[3]).toBe(255);
  expect(px.centre[0]).toBeGreaterThan(200);
});

test('MP4 export is a playable H.264 video with even dimensions', async ({ page }) => {
  await setup(page, 201, 151, 'transparent');
  await page.getByTestId('btn-export').click();
  await page.getByTestId('export-format-mp4').click();
  // Transparent documents get a matte colour for MP4.
  await expect(page.getByTestId('export-matte')).toBeVisible();
  const start = page.getByTestId('export-start');
  await expect(start.or(page.getByTestId('export-mp4-unsupported'))).toBeVisible();
  // Wait for the codec check to settle.
  await expect.poll(async () => (await start.isEnabled()) || (await page.getByTestId('export-mp4-unsupported').isVisible())).toBe(true);
  test.skip(await page.getByTestId('export-mp4-unsupported').isVisible(), 'This Chromium build has no H.264 encoder');

  await expect(page.getByTestId('export-summary')).toContainText('202×152');
  const mp4 = await downloadFrom(page, () => start.click());
  expect(mp4.download.suggestedFilename()).toBe('animation.mp4');
  mkdirSync('test-results/exports', { recursive: true });
  writeFileSync('test-results/exports/animation.mp4', mp4.bytes);
  const info = inspectVideo(new Uint8Array(mp4.bytes));
  expect(info).toMatchObject({ brand: 'isom', codec: 'avc1', width: 202, height: 152, sampleCount: 45 });
  expect(info.keyFrames).toBeGreaterThanOrEqual(2);
  expect(info.duration / info.timescale).toBeCloseTo(3, 5);

  // The browser itself can play it.
  const meta = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const v = document.createElement('video');
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve();
      v.onerror = () => reject(new Error(`video error ${v.error?.code}`));
    });
    return { w: v.videoWidth, h: v.videoHeight, d: v.duration };
  }, Buffer.from(mp4.bytes).toString('base64'));
  expect(meta.w).toBe(202);
  expect(meta.h).toBe(152);
  expect(meta.d).toBeCloseTo(3, 1);
  await expect(page.getByTestId('export-video-preview')).toBeVisible();
});
