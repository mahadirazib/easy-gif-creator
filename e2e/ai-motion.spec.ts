import { expect, test, type Page } from '@playwright/test';
import { createDocument, layerItem, trackErrors } from './helpers';

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
});
test.afterEach(() => {
  expect(errors, 'console / page errors').toEqual([]);
});

/** Replaces the language model with a function, so no model is downloaded. */
async function mockModel(page: Page, answers: Record<string, unknown>) {
  await page.addInitScript((map) => {
    (window as unknown as { __aiMock: (m: { content: string }[]) => string }).__aiMock = (messages) => {
      const last = messages[messages.length - 1].content;
      for (const [k, v] of Object.entries(map)) if (last.includes(k)) return typeof v === 'string' ? v : JSON.stringify(v);
      return 'Sorry, no idea.';
    };
  }, answers);
}

test('AI is off by default: no worker, no model download, no AI code loaded', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await createDocument(page, 400, 300);
  await expect(page.getByTestId('ai-toggle')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('ai-panel')).toHaveCount(0);
  // Open the panel: it explains AI and offers to enable it, still without loading anything.
  await page.getByTestId('ai-open-panel').click();
  await expect(page.getByTestId('ai-disabled-hint')).toBeVisible();
  await page.waitForTimeout(300);
  expect(requests.filter((u) => /ai\.worker|pipeline|huggingface|\.onnx|ort-wasm/.test(u))).toEqual([]);
});

test('enabling AI loads the worker; disabling terminates it', async ({ page }) => {
  // Block real model downloads: we only check the worker lifecycle and the error path.
  // (The default model is served by the app itself from /models/, the others come from Hugging Face.)
  await page.route(/huggingface\.co|hf\.co|\/models\//, (r) => r.abort());
  await createDocument(page, 400, 300);
  const workerStarted = page.waitForEvent('worker');
  await page.getByTestId('ai-toggle').click();
  const worker = await workerStarted;
  expect(worker.url()).toMatch(/ai\.worker/);
  await expect(page.getByTestId('ai-panel')).toBeVisible();
  // The download fails (blocked) → an error with a retry button, not a crash.
  await expect(page.getByTestId('ai-error')).toBeVisible({ timeout: 30_000 });
  const closed = new Promise<void>((resolve) => worker.on('close', () => resolve()));
  await page.getByTestId('ai-toggle').click();
  await closed; // worker.terminate() was called
  await expect(page.getByTestId('ai-toggle')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('ai-disabled-hint')).toBeVisible();
  // The blocked model download is expected here.
  errors = errors.filter((e) => !/huggingface\.co|\/models\//.test(e));
});

test('chat applies the model’s JSON actions to the canvas as one undo step', async ({ page }) => {
  await mockModel(page, {
    'yellow star': {
      reply: 'Added a spinning yellow star.',
      actions: [
        { action: 'create_shape', shape: 'star', color: 'yellow', size: 'medium', at: 'center', name: 'Star' },
        { action: 'animate', target: 'Star', effect: 'spin' },
        { action: 'bogus', target: 'Star' },
      ],
    },
    // Broken JSON with single quotes and a trailing comma, wrapped in chatter.
    'move the star': "Sure! {'reply': 'Moving it.', 'actions': [{'action': 'move', 'target': 'Star', 'from': 'left', 'to': 'right', 'start': 0, 'end': 2},]}",
  });
  await createDocument(page, 400, 300);
  await page.getByTestId('ai-toggle').click();
  await expect(page.getByTestId('ai-device')).toContainText('mock');

  await page.getByTestId('ai-input').fill('Add a yellow star in the center and make it spin');
  await page.getByTestId('ai-input').press('Enter');
  const reply = page.getByTestId('ai-msg-assistant').last();
  await expect(reply).toContainText('Added a spinning yellow star.');
  await expect(reply.getByTestId('ai-msg-log')).toContainText('Added Star');
  await expect(reply.getByTestId('ai-msg-warnings')).toContainText('invalid action');
  await expect(layerItem(page, 'Star')).toBeVisible();
  await expect(page.getByTestId('prop-x')).toHaveValue('155'); // 400/2 − (30% of 300)/2

  await page.getByTestId('ai-input').fill('now move the star across');
  await page.getByTestId('ai-send').click();
  await expect(page.getByTestId('ai-msg-assistant')).toHaveCount(2);
  await expect(page.getByTestId('ai-msg-assistant').last()).toContainText('Moving it.');
  // X and Y are now keyframed → the motion path appears.
  await expect(page.getByTestId('motion-path')).toBeVisible();

  // One reply = one undo step.
  await page.getByTestId('btn-undo').click();
  await expect(page.getByTestId('motion-path')).toHaveCount(0);
  await page.getByTestId('btn-undo').click();
  await expect(layerItem(page, 'Star')).toHaveCount(0);
});

test('the AI adds icons from the library, draws them on, and explains what it can not do', async ({ page }) => {
  await mockModel(page, {
    'bell icon': {
      reply: 'Added a bell that draws itself.',
      actions: [
        { action: 'create_icon', icon: 'bell', color: 'red', at: 'center', name: 'Bell' },
        { action: 'animate', target: 'Bell', effect: 'drawOn' },
      ],
    },
    music: { reply: "I can't add sound; the editor only makes silent animations.", actions: [] },
  });
  await createDocument(page, 400, 300);
  await page.getByTestId('ai-toggle').click();
  await page.getByTestId('ai-input').fill('add a red bell icon in the center that draws itself');
  await page.getByTestId('ai-input').press('Enter');
  const reply = page.getByTestId('ai-msg-assistant').last();
  await expect(reply).toHaveAttribute('data-source', 'model');
  await expect(reply.getByTestId('ai-msg-log')).toContainText('Added the bell icon');
  await expect(reply.getByTestId('ai-msg-log')).toContainText('Applied drawOn');
  // The icon is a real shape layer (or a group of them) with its outline keyframed to draw on.
  await page.getByTestId('ai-close-panel').click();
  const first = page.getByTestId('layer-item').first();
  await expect(first).toBeVisible();
  await page.getByTestId('layer-item').last().click();
  await expect(page.getByTestId('line-drawing')).toBeVisible();
  await expect(page.getByTestId('prop-stroke')).toHaveValue('#ff0000');

  await page.getByTestId('ai-open-panel').click();
  await page.getByTestId('ai-input').fill('add background music');
  await page.getByTestId('ai-input').press('Enter');
  await expect(page.getByTestId('ai-msg-assistant').last()).toContainText("I can't add sound");
});

test('keyword fallback kicks in when the model returns no actions', async ({ page }) => {
  await mockModel(page, {});
  await createDocument(page, 400, 300);
  await page.getByTestId('ai-toggle').click();
  await page.getByTestId('ai-input').fill('add a small blue circle at the top and make it bounce');
  await page.getByTestId('ai-input').press('Enter');
  await expect(page.getByTestId('ai-msg-assistant').last()).toHaveAttribute('data-source', 'rules');
  await expect(layerItem(page, 'Circle 1')).toBeVisible();
});

test('adds quoted text and animates it, even with a typo and a model that draws a shape instead', async ({ page }) => {
  await mockModel(page, { '70%': { reply: 'ok', actions: [{ action: 'create_shape', shape: 'rect', name: 'Off' }] } });
  await createDocument(page, 400, 300);
  await page.getByTestId('ai-toggle').click();
  await page.getByTestId('ai-input').fill('add "70% Off" at the center and make it wigle');
  await page.getByTestId('ai-input').press('Enter');
  await expect(page.getByTestId('ai-msg-assistant').last()).toHaveAttribute('data-source', 'rules');
  await expect(layerItem(page, '70% Off')).toBeVisible();
  await expect(page.getByTestId('layer-item')).toHaveCount(1);
  await page.getByTestId('ai-close-panel').click();
  await layerItem(page, '70% Off').click();
  await expect(page.getByTestId('preset-wiggle')).toHaveAttribute('aria-pressed', 'true');
});

test('motion path: raw vs smooth, smoothness slider, simplify, drag a point', async ({ page }) => {
  await mockModel(page, {
    zigzag: {
      reply: 'ok',
      actions: [
        { action: 'create_shape', shape: 'circle', size: 40, at: { x: 50, y: 150 }, name: 'Dot' },
        { action: 'keyframes', target: 'Dot', property: 'x', frames: [{ time: 0, value: 50 }, { time: 0.5, value: 125 }, { time: 1, value: 200 }, { time: 2, value: 350 }] },
        { action: 'keyframes', target: 'Dot', property: 'y', frames: [{ time: 0, value: 150 }, { time: 0.5, value: 150 }, { time: 1, value: 150 }, { time: 2, value: 50 }] },
      ],
    },
  });
  await createDocument(page, 400, 300);
  await page.getByTestId('ai-toggle').click();
  await page.getByTestId('ai-input').fill('zigzag');
  await page.getByTestId('ai-input').press('Enter');
  await expect(layerItem(page, 'Dot')).toBeVisible();
  await page.getByTestId('ai-close-panel').click();

  const section = page.getByTestId('motion-path-properties');
  await expect(section).toBeVisible();
  await expect(page.getByTestId('motion-raw')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('motion-path-key')).toHaveCount(4);
  const rawPoints = await page.locator('[data-testid="motion-path"] polyline').first().getAttribute('points');

  await page.getByTestId('motion-smooth').click();
  await expect(page.getByTestId('motion-path')).toHaveAttribute('data-smoothing', '1');
  const smoothPoints = await page.locator('[data-testid="motion-path"] polyline').first().getAttribute('points');
  expect(smoothPoints).not.toBe(rawPoints);

  await page.getByTestId('motion-smoothing').fill('0.5');
  await expect(page.getByTestId('motion-path')).toHaveAttribute('data-smoothing', '0.5');

  // The 0.5 s point lies on the straight line → simplify removes it.
  await expect(page.getByTestId('motion-simplify')).toHaveText(/4 → 3/);
  await page.getByTestId('motion-simplify').click();
  await expect(page.getByTestId('motion-path-key')).toHaveCount(3);

  // Drag the middle point down by 40 canvas px; the layer's Y keyframe follows.
  const dot = page.getByTestId('motion-path-key').nth(1);
  const box = (await dot.boundingBox())!;
  const zoom = ((await page.getByTestId('stage-overlay').boundingBox())!.width) / 400;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 20 * zoom, { steps: 3 });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40 * zoom, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByTestId('time-display')).toContainText('1.00');
  await expect(page.getByTestId('prop-y')).toHaveValue('170'); // centre 150 + 40 → top-left 170
  // One drag = one undo step.
  await page.getByTestId('btn-undo').click();
  await expect(page.getByTestId('prop-y')).toHaveValue('130');
});
