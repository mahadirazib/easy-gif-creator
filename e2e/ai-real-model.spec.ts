import { expect, test } from '@playwright/test';
import { createDocument, layerItem } from './helpers';

/**
 * Runs the REAL on-device model (downloads ≈365 MB on the first run). Opt-in:
 *   AI_REAL=1 CI=1 npx playwright test e2e/ai-real-model.spec.ts
 */
test.skip(!process.env.AI_REAL, 'set AI_REAL=1 to download and run the real model');
// AI_WEBGPU=1 asks Chromium for WebGPU (works on most desktop GPUs, even headless).
if (process.env.AI_WEBGPU) test.use({ launchOptions: { args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] } });

test('real model loads in a worker and turns a request into canvas changes', async ({ page }) => {
  test.setTimeout(900_000);
  await createDocument(page, 500, 500);
  await page.getByTestId('ai-toggle').click();
  await expect(page.getByTestId('ai-progress')).toBeVisible();
  await expect(page.getByTestId('ai-device')).toBeVisible({ timeout: 840_000 });
  console.log('device:', await page.getByTestId('ai-device').textContent());

  for (const request of ['Add a yellow star in the center and make it spin', 'add a small blue circle at the top left that bounces']) {
    const before = await page.getByTestId('ai-msg-assistant').count();
    await page.getByTestId('ai-input').fill(request);
    await page.getByTestId('ai-input').press('Enter');
    await expect(page.getByTestId('ai-msg-assistant')).toHaveCount(before + 1, { timeout: 180_000 });
    const msg = page.getByTestId('ai-msg-assistant').last();
    await msg.getByText('model output').click();
    console.log(`\n> ${request}\nsource=${await msg.getAttribute('data-source')}\n${await msg.innerText()}`);
  }
  await expect(layerItem(page, 'Star').or(page.locator('[data-testid="layer-item"]').first())).toBeVisible();

  // Turning AI off terminates the worker.
  await page.getByTestId('ai-toggle').click();
  await expect(page.getByTestId('ai-disabled-hint')).toBeVisible();
});
