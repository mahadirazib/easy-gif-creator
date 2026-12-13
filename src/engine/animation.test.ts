import { describe, expect, it } from 'vitest';
import { computeAnimationState, fitSpeedToLifetime, isLayerActive, presetSettings, PRESET_ORDER } from './animation';
import { createDocument, createShapeLayer } from './factory';
import type { AnimationPreset, Layer } from '../types/document';

const doc = createDocument(500, 500);

function layerWith(preset: AnimationPreset, extra: Partial<Layer> = {}): Layer {
  const base = createShapeLayer(doc, 'circle', { x: 200, y: 200, width: 100, height: 100, ...extra } as Partial<Layer> as never);
  return { ...base, animation: presetSettings(preset, base.endTime - base.startTime) };
}

describe('isLayerActive', () => {
  it('is inclusive of start and exclusive of end', () => {
    const l = { ...layerWith('none'), startTime: 1, endTime: 2 };
    expect(isLayerActive(l, 0.99)).toBe(false);
    expect(isLayerActive(l, 1)).toBe(true);
    expect(isLayerActive(l, 1.999)).toBe(true);
    expect(isLayerActive(l, 2)).toBe(false);
  });

  it('handles float frame times like 30/30', () => {
    const l = { ...layerWith('none'), startTime: 1, endTime: 2 };
    expect(isLayerActive(l, 30 / 30)).toBe(true);
    expect(isLayerActive(l, (3 * 20) / 30)).toBe(false);
  });

  it('hidden layers are never active', () => {
    expect(isLayerActive({ ...layerWith('none'), visible: false }, 0.5)).toBe(false);
  });
});

describe('computeAnimationState', () => {
  it('none is identity', () => {
    expect(computeAnimationState(layerWith('none'), 1, doc)).toEqual({ dx: 0, dy: 0, scale: 1, rotation: 0, opacity: 1 });
  });

  it('every preset produces finite values across the timeline', () => {
    for (const preset of PRESET_ORDER) {
      const l = layerWith(preset);
      for (let t = 0; t < 3; t += 1 / 15) {
        const s = computeAnimationState(l, t, doc);
        for (const v of Object.values(s)) expect(Number.isFinite(v)).toBe(true);
        expect(s.opacity).toBeGreaterThanOrEqual(0);
        expect(s.opacity).toBeLessThanOrEqual(1);
      }
    }
  });

  it('pulse starts at 1, peaks mid-cycle and returns to 1 (seamless loop)', () => {
    const l = layerWith('pulse'); // 1 cycle/s over 3s
    expect(computeAnimationState(l, 0, doc).scale).toBeCloseTo(1);
    expect(computeAnimationState(l, 0.5, doc).scale).toBeCloseTo(1.15);
    expect(computeAnimationState(l, 1, doc).scale).toBeCloseTo(1);
  });

  it('pulse intensity scales amplitude', () => {
    const l = layerWith('pulse');
    l.animation.intensity = 2;
    expect(computeAnimationState(l, 0.5, doc).scale).toBeCloseTo(1.3);
  });

  it('spin rotates through a full turn per cycle', () => {
    const l = layerWith('spin');
    const period = 1 / l.animation.speed;
    expect(computeAnimationState(l, 0, doc).rotation).toBeCloseTo(0);
    expect(computeAnimationState(l, period / 4, doc).rotation).toBeCloseTo(90);
    expect(computeAnimationState(l, period / 2, doc).rotation).toBeCloseTo(180);
  });

  it('spinReverse rotates the other way', () => {
    const l = layerWith('spinReverse');
    const period = 1 / l.animation.speed;
    expect(computeAnimationState(l, period / 4, doc).rotation).toBeCloseTo(-90);
  });

  it('blink alternates opacity', () => {
    const l = layerWith('blink'); // 2 cycles/s
    expect(computeAnimationState(l, 0.1, doc).opacity).toBe(1);
    expect(computeAnimationState(l, 0.3, doc).opacity).toBe(0);
  });

  it('scaleUpFade grows while fading out, then repeats', () => {
    const l = layerWith('scaleUpFade'); // 1 cycle/s
    expect(computeAnimationState(l, 0, doc)).toMatchObject({ scale: 1, opacity: 1 });
    const mid = computeAnimationState(l, 0.5, doc);
    expect(mid.scale).toBeGreaterThan(1);
    expect(mid.opacity).toBeLessThan(1);
    expect(computeAnimationState(l, 0.999, doc).opacity).toBeLessThan(0.01);
    expect(computeAnimationState(l, 1, doc)).toMatchObject({ scale: 1, opacity: 1 });
  });

  it('scaleDownFade shrinks while fading, and holds the end state when played once', () => {
    const l = layerWith('scaleDownFade');
    const mid = computeAnimationState(l, 0.5, doc);
    expect(mid.scale).toBeLessThan(1);
    expect(mid.opacity).toBeLessThan(1);
    l.animation.loop = 'once';
    expect(computeAnimationState(l, 2, doc).opacity).toBe(0);
  });

  it('slide-in starts fully off canvas and ends in place', () => {
    const left = layerWith('slideInLeft');
    const s0 = computeAnimationState(left, 0, doc);
    expect(left.x + left.width + s0.dx).toBeLessThanOrEqual(0.001);
    expect(computeAnimationState(left, 2, doc).dx).toBeCloseTo(0);

    const right = layerWith('slideInRight');
    expect(right.x + computeAnimationState(right, 0, doc).dx).toBeGreaterThanOrEqual(doc.width - 0.001);

    const top = layerWith('slideInTop');
    expect(top.y + top.height + computeAnimationState(top, 0, doc).dy).toBeLessThanOrEqual(0.001);

    const bottom = layerWith('slideInBottom');
    expect(bottom.y + computeAnimationState(bottom, 0, doc).dy).toBeGreaterThanOrEqual(doc.height - 0.001);
  });

  it('zoomIn grows from 0, zoomOut shrinks to 0 at the end', () => {
    expect(computeAnimationState(layerWith('zoomIn'), 0, doc).scale).toBe(0);
    expect(computeAnimationState(layerWith('zoomIn'), 2, doc).scale).toBeCloseTo(1);
    const z = layerWith('zoomOut');
    expect(computeAnimationState(z, 0.5, doc).scale).toBe(1);
    expect(computeAnimationState(z, 2.999, doc).scale).toBeLessThan(0.05);
  });

  it('delay postpones the effect', () => {
    const l = layerWith('pulse');
    l.animation.delay = 1;
    expect(computeAnimationState(l, 0.5, doc).scale).toBe(1);
    expect(computeAnimationState(l, 1.5, doc).scale).toBeCloseTo(1.15);
  });

  it('play-once periodic effects rest after one cycle', () => {
    const l = layerWith('shake');
    l.animation.loop = 'once';
    expect(computeAnimationState(l, 2, doc)).toMatchObject({ dx: 0, dy: 0, rotation: 0, scale: 1 });
  });

  it('is deterministic', () => {
    const l = layerWith('wiggle');
    expect(computeAnimationState(l, 1.2345, doc)).toEqual(computeAnimationState(l, 1.2345, doc));
  });
});

describe('presetSettings / fitSpeedToLifetime', () => {
  it('periodic presets fit a whole number of cycles in the lifetime', () => {
    for (const p of ['pulse', 'spin', 'float', 'shake', 'wiggle', 'blink', 'bounce', 'scaleUpFade', 'scaleDownFade'] as AnimationPreset[]) {
      const s = presetSettings(p, 2.5);
      const cycles = s.speed * 2.5;
      expect(Math.abs(cycles - Math.round(cycles))).toBeLessThan(0.01);
    }
  });

  it('fits speed', () => {
    expect(fitSpeedToLifetime(0.5, 3)).toBeCloseTo(2 / 3, 3);
    expect(fitSpeedToLifetime(0.1, 3)).toBeCloseTo(1 / 3, 3);
  });
});
