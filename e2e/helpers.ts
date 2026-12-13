import { expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** Collects console errors, page errors and failed requests for a page. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    // In dev mode, React warnings count as failures too.
    if (process.env.E2E_DEV && msg.type() === 'warning') errors.push(`console.warn: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => {
    // Object URLs revoked after download are not failures of the app.
    if (!req.url().startsWith('blob:')) errors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText}`);
  });
  return errors;
}

export const SECTIONS = ['layers', 'properties', 'mask', 'timing', 'animation'] as const;

/** Turns on every sidebar section (only Layers + Properties are on by default). */
export async function showAllSections(page: Page) {
  for (const id of SECTIONS) {
    const btn = page.getByTestId(`section-toggle-${id}`);
    if ((await btn.getAttribute('aria-pressed')) !== 'true') await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
  }
}

/**
 * Opens the app and creates a document via the startup dialog. Most specs drive
 * the Mask / Timing / Animation sections, so they're shown unless `defaultSections`.
 */
export async function createDocument(page: Page, width = 500, height = 500, bg: 'color' | 'transparent' = 'color', defaultSections = false) {
  await page.goto('/');
  const dialog = page.getByTestId('new-document-dialog');
  await expect(dialog).toBeVisible();
  await fillNumber(page.getByTestId('new-doc-width'), width);
  await fillNumber(page.getByTestId('new-doc-height'), height);
  await page.getByTestId(`new-doc-bg-${bg}`).click();
  await page.getByTestId('new-doc-create').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('doc-dimensions')).toHaveText(`${width} × ${height} px`);
  if (!defaultSections) await showAllSections(page);
}

export async function fillNumber(input: Locator, value: number | string) {
  await input.fill(String(value));
  await input.press('Enter');
}

/** Generates a PNG in the browser (gradient "product photo") and returns its bytes. */
export async function makePng(page: Page, width: number, height: number, seed = 0): Promise<Buffer> {
  const b64 = await page.evaluate(
    ({ width, height, seed }) => {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, width, height);
      g.addColorStop(0, seed ? '#0ea5e9' : '#f59e0b');
      g.addColorStop(1, seed ? '#1e3a8a' : '#7c2d12');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillRect(width * 0.3, height * 0.3, width * 0.4, height * 0.4);
      return c.toDataURL('image/png').split(',')[1];
    },
    { width, height, seed },
  );
  return Buffer.from(b64, 'base64');
}

/** Simulates dragging files from the OS onto the workspace and dropping them on a drop zone. */
export async function dropFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[], zone: 'layer' | 'background') {
  const payload = files.map((f) => ({ name: f.name, type: f.mimeType, b64: f.buffer.toString('base64') }));
  const dataTransfer = await page.evaluateHandle((items) => {
    const dt = new DataTransfer();
    for (const it of items) {
      const bin = atob(it.b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      dt.items.add(new File([bytes], it.name, { type: it.type }));
    }
    return dt;
  }, payload);
  const workspace = page.getByTestId('workspace');
  await workspace.dispatchEvent('dragenter', { dataTransfer });
  await workspace.dispatchEvent('dragover', { dataTransfer });
  const target = page.getByTestId(`drop-zone-${zone}`);
  await expect(target).toBeVisible();
  await target.dispatchEvent('dragover', { dataTransfer });
  await target.dispatchEvent('drop', { dataTransfer });
  await expect(page.getByTestId('drop-overlay')).toBeHidden();
}

/** Centre of the canvas element in page coordinates plus doc→screen mapping. */
export async function canvasGeometry(page: Page) {
  const canvas = page.getByTestId('stage-canvas');
  const box = (await canvas.boundingBox())!;
  const docW = Number(await canvas.getAttribute('data-doc-width'));
  const docH = Number(await canvas.getAttribute('data-doc-height'));
  const scale = box.width / docW;
  return {
    box,
    scale,
    toScreen: (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale }),
    docW,
    docH,
  };
}

/** Snapshot of the stage canvas pixels as a data URL. */
export async function canvasSnapshot(page: Page): Promise<string> {
  return page.getByTestId('stage-canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'));
}

/** RGBA of a document pixel on the stage canvas. */
export async function canvasPixel(page: Page, x: number, y: number): Promise<[number, number, number, number]> {
  return page.getByTestId('stage-canvas').evaluate(
    (c: HTMLCanvasElement, { x, y }) => {
      // Copy into a scratch canvas so we never read back from the app's own canvas.
      const s = c.width / Number(c.dataset.docWidth);
      const scratch = document.createElement('canvas');
      scratch.width = 1;
      scratch.height = 1;
      const ctx = scratch.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(c, Math.floor(x * s), Math.floor(y * s), 1, 1, 0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3]] as [number, number, number, number];
    },
    { x, y },
  );
}

export function layerItem(page: Page, name: string): Locator {
  return page.locator(`[data-testid="layer-item"][data-layer-name="${name}"]`);
}

export async function layerIdByName(page: Page, name: string): Promise<string> {
  const id = await layerItem(page, name).getAttribute('data-layer-id');
  if (!id) throw new Error(`Layer ${name} not found`);
  return id;
}

export async function downloadFrom(page: Page, trigger: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const path = await download.path();
  return { download, path: path!, bytes: readFileSync(path!) };
}
