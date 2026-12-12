import type { Easing } from '../types/document';

const c1 = 1.70158;
const c3 = c1 + 1;

function easeOutBounce(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

export const EASINGS: Record<Easing, (t: number) => number> = {
  linear: (t) => t,
  easeIn: (t) => t * t * t,
  easeOut: (t) => 1 - Math.pow(1 - t, 3),
  easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  easeOutBack: (t) => 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2),
  easeOutBounce,
};

export const EASING_LABELS: Record<Easing, string> = {
  linear: 'Linear',
  easeIn: 'Ease In',
  easeOut: 'Ease Out',
  easeInOut: 'Ease In-Out',
  easeOutBack: 'Back (overshoot)',
  easeOutBounce: 'Bounce',
};

export function applyEasing(easing: Easing, t: number): number {
  // Exact endpoints: some curves (e.g. back) carry float error at 0/1.
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const fn = EASINGS[easing] ?? EASINGS.linear;
  return fn(t);
}
