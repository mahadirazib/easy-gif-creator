import type { TextLayer } from '../types/document';

export type TextStyle = Pick<
  TextLayer,
  'text' | 'fontFamily' | 'fontSize' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing' | 'strokeEnabled' | 'strokeWidth'
>;

export function fontString(s: Pick<TextLayer, 'fontStyle' | 'fontWeight' | 'fontSize' | 'fontFamily'>): string {
  return `${s.fontStyle} ${s.fontWeight} ${s.fontSize}px ${s.fontFamily}`;
}

export function textLines(text: string): string[] {
  return text.length === 0 ? [''] : text.split(/\r?\n/);
}

export function textPadding(s: Pick<TextLayer, 'strokeEnabled' | 'strokeWidth' | 'fontSize'>): number {
  return Math.ceil((s.strokeEnabled ? s.strokeWidth / 2 : 0) + Math.max(2, s.fontSize * 0.08));
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  try {
    const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
    measureCtx = !isJsdom && typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  } catch {
    measureCtx = null;
  }
  return measureCtx;
}

/** Width of one line of text, honouring letter-spacing. Falls back to an estimate without a canvas. */
export function measureLineWidth(line: string, s: TextStyle, ctx?: CanvasRenderingContext2D | null): number {
  const c = ctx ?? getMeasureContext();
  const spacing = s.letterSpacing * Math.max(0, [...line].length - 1);
  if (!c) return line.length * s.fontSize * 0.6 + spacing;
  c.font = fontString(s);
  if ('letterSpacing' in c) (c as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
  return c.measureText(line).width + spacing;
}

/** Bounding box size of a text layer's content (used to auto-size text layers). */
export function measureText(s: TextStyle): { width: number; height: number } {
  const lines = textLines(s.text);
  const pad = textPadding(s);
  const maxW = Math.max(...lines.map((l) => measureLineWidth(l, s)), s.fontSize * 0.25);
  const lineH = s.fontSize * s.lineHeight;
  return {
    width: Math.ceil(maxW + pad * 2),
    height: Math.ceil(lines.length * lineH + pad * 2),
  };
}
