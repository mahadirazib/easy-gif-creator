import { describe, expect, it } from 'vitest';
import { createDocument } from '../engine/factory';
import { getParsedPath } from '../engine/pathData';
import { parseColor } from './svgColor';
import { MAX_SVG_LAYERS, SvgImportError, svgToLayers } from './svgImport';
import type { ShapeLayer, TextLayer } from '../types/document';

const doc = createDocument(500, 500);

describe('parseColor', () => {
  it('reads hex, rgb, hsl and names', () => {
    expect(parseColor('#abc')).toEqual({ hex: '#aabbcc', alpha: 1 });
    expect(parseColor('#11223380')!.alpha).toBeCloseTo(0.5, 2);
    expect(parseColor('rgb(255, 0, 0)')).toEqual({ hex: '#ff0000', alpha: 1 });
    expect(parseColor('rgba(0,0,255,.25)')).toEqual({ hex: '#0000ff', alpha: 0.25 });
    expect(parseColor('hsl(120, 100%, 50%)')!.hex).toBe('#00ff00');
    expect(parseColor('RebeccaPurple')!.hex).toBe('#663399');
    expect(parseColor('nonsense')).toBeNull();
  });
});

describe('svgToLayers', () => {
  it('converts basic shapes, fits the viewport into 80% of the canvas and keeps layout', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
      <rect x="0" y="0" width="50" height="50" fill="red"/>
      <circle cx="75" cy="75" r="25" fill="#00f" stroke="black" stroke-width="2"/>
    </svg>`;
    const { layers, skipped } = svgToLayers(svg, doc);
    expect(skipped).toEqual([]);
    expect(layers).toHaveLength(2);
    const [rect, circle] = layers as ShapeLayer[];
    // 100 → 400 px (k = 4), centred: viewport starts at 50.
    expect(rect).toMatchObject({ type: 'shape', shape: 'path', x: 50, y: 50, width: 200, height: 200, fill: '#ff0000', fillEnabled: true, strokeEnabled: false, name: 'Rectangle 1' });
    expect(circle).toMatchObject({ fill: '#0000ff', strokeEnabled: true, stroke: '#000000', strokeWidth: 8 });
    // Stroke straddles the outline, so the box grows by half the stroke on each side.
    expect(circle.x).toBeCloseTo(250 - 4, 1);
    expect(circle.width).toBeCloseTo(200 + 8, 1);
    expect(getParsedPath(rect.pathData)!.bounds).toEqual({ x: 0, y: 0, width: 200, height: 200 });
  });

  it('applies group transforms, inheritance, classes and opacity', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
      <style>.teal { fill: teal } #big { stroke: rgb(255,0,0); stroke-width: 4 }</style>
      <g transform="translate(100 0)" fill="orange" opacity="0.5">
        <path d="M0 0h50v50h-50z"/>
        <path class="teal" d="M0 100h50v50h-50z" fill-opacity="0.5"/>
        <path id="big" d="M0 150h10v10h-10z" style="fill:none"/>
      </g>
      <path d="M0 0h10v10z" display="none"/>
    </svg>`;
    const { layers } = svgToLayers(svg, doc);
    expect(layers).toHaveLength(3);
    const [a, b, c] = layers as ShapeLayer[];
    expect(a.fill).toBe('#ffa500');
    expect(a.opacity).toBe(0.5);
    // x: (100 → *2 = 200) + offset 50 (200×200 viewport fitted to 400 → k=2).
    expect(a.x).toBe(250);
    expect(b.fill).toBe('#008080');
    expect(b.opacity).toBe(0.25);
    expect(c.name).toBe('big');
    expect(c.fillEnabled).toBe(false);
    expect(c.stroke).toBe('#ff0000');
  });

  it('maps linear and radial gradients', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">
      <defs>
        <linearGradient id="base"><stop offset="0" stop-color="#ff0000"/><stop offset="100%" style="stop-color:#0000ff"/></linearGradient>
        <linearGradient id="down" xlink:href="#base" x1="0" y1="0" x2="0" y2="1"/>
        <radialGradient id="rad"><stop offset="0" stop-color="white"/><stop offset="1" stop-color="black"/></radialGradient>
      </defs>
      <rect width="10" height="5" fill="url(#base)"/>
      <rect y="5" width="10" height="5" fill="url(#down)"/>
      <circle cx="5" cy="5" r="2" fill="url('#rad')"/>
    </svg>`;
    const [h, v, r] = svgToLayers(svg, doc).layers as ShapeLayer[];
    expect(h.fillType).toBe('linear');
    expect(h.gradientAngle).toBe(90);
    expect(h.gradientStops).toEqual([
      { offset: 0, color: '#ff0000' },
      { offset: 1, color: '#0000ff' },
    ]);
    expect(v.gradientAngle).toBe(180);
    expect(v.gradientStops[1].color).toBe('#0000ff');
    expect(r.fillType).toBe('radial');
  });

  it('follows <use>, keeps evenodd, converts text and reports what it skipped', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100">
      <defs><path id="sq" d="M0 0h10v10h-10z"/></defs>
      <use href="#sq" x="20" fill="green"/>
      <path d="M0 0h40v40h-40zM10 10h20v20h-20z" fill-rule="evenodd"/>
      <text x="50" y="80" font-size="10" text-anchor="middle" fill="#123456" font-weight="bold">Hi there</text>
      <image href="x.png" width="10" height="10"/>
      <rect width="5" height="5" filter="url(#f)"/>
    </svg>`;
    const { layers, skipped } = svgToLayers(svg, doc);
    const used = layers[0] as ShapeLayer;
    expect(used.fill).toBe('#008000');
    expect(used.x).toBe(50 + 20 * 4);
    expect((layers[1] as ShapeLayer).fillRule).toBe('evenodd');
    const text = layers.find((l) => l.type === 'text') as TextLayer;
    expect(text).toMatchObject({ text: 'Hi there', fontSize: 40, color: '#123456', fontWeight: 700, align: 'center' });
    // Centred on the anchor x (50 → 250).
    expect(text.x + text.width / 2).toBeCloseTo(250, 0);
    expect(skipped).toEqual(['1 embedded image', '1 filter effect']);
  });

  it('fits artwork bounds when the SVG declares no size', () => {
    const { layers } = svgToLayers('<svg xmlns="http://www.w3.org/2000/svg"><path d="M100 100h10v20h-10z"/></svg>', doc);
    expect(layers[0]).toMatchObject({ x: 150, y: 50, width: 200, height: 400 });
  });

  it('rejects broken markup and oversized files', () => {
    expect(() => svgToLayers('<svg><path', doc)).toThrow(SvgImportError);
    expect(() => svgToLayers('<html></html>', doc)).toThrow(SvgImportError);
    const many = Array.from({ length: MAX_SVG_LAYERS + 1 }, (_, i) => `<rect x="${i}" width="1" height="1"/>`).join('');
    expect(() => svgToLayers(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${many}</svg>`, doc)).toThrow(/too slow/);
  });
});
