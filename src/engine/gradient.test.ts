import { beforeEach, describe, expect, it } from 'vitest';
import { colorAt, gradientCss, gradientGeometry, newStopOffset } from './gradient';
import { createDocument, createShapeLayer, createTextLayer, defaultBackground } from './factory';
import { maskLayerIds } from './renderer';
import { resolveLayer } from './keyframes';
import { parseProject, serializeProject } from '../lib/project';
import { useEditor } from '../store/editorStore';

const stops = [
  { offset: 0, color: '#000000' },
  { offset: 1, color: '#ffffff' },
];

describe('gradient helpers', () => {
  it('colorAt interpolates between the surrounding stops (unsorted input is fine)', () => {
    expect(colorAt([stops[1], stops[0]], 0.5)).toBe('#808080');
    expect(colorAt(stops, -1)).toBe('#000000');
    expect(colorAt(stops, 2)).toBe('#ffffff');
  });

  it('newStopOffset picks the middle of the widest gap', () => {
    expect(newStopOffset(stops)).toBe(0.5);
    expect(newStopOffset([...stops, { offset: 0.5, color: '#f00' }])).toBe(0.25);
    expect(newStopOffset([{ offset: 0.2, color: '#000' }, { offset: 0.4, color: '#fff' }])).toBe(0.7);
  });

  it('linear geometry follows the CSS angle convention', () => {
    const right = gradientGeometry('linear', 90, 200, 100);
    expect(right).toMatchObject({ x0: -100, x1: 100 });
    expect(right.type === 'linear' && Math.abs(right.y0)).toBeLessThan(1e-9);
    const up = gradientGeometry('linear', 0, 200, 100);
    expect(up.type === 'linear' && [up.y0, up.y1]).toEqual([50, -50]); // bottom → top
    const diag = gradientGeometry('linear', 45, 100, 100);
    // Corner to corner: half-length = (100·sin45 + 100·cos45)/2
    expect(diag.type === 'linear' && Math.hypot(diag.x1, diag.y1)).toBeCloseTo(70.71, 1);
    expect(gradientGeometry('radial', 0, 300, 100)).toEqual({ type: 'radial', r: 150 });
  });

  it('gradientCss mirrors the canvas fill for previews', () => {
    expect(gradientCss({ fillType: 'linear', gradientAngle: 45, gradientStops: stops })).toBe('linear-gradient(45deg, #000000 0%, #ffffff 100%)');
    expect(gradientCss({ fillType: 'radial', gradientAngle: 0, gradientStops: stops })).toBe('radial-gradient(circle farthest-side, #000000 0%, #ffffff 100%)');
    expect(gradientCss({ fillType: 'solid', gradientAngle: 0, gradientStops: stops }, '#123456')).toBe('#123456');
  });

  it('gradient angle can be keyframed', () => {
    const doc = createDocument(100, 100);
    const l = createShapeLayer(doc, 'rect', {
      fillType: 'linear',
      keyframes: {
        gradientAngle: [
          { id: 'a', time: 0, value: 0, easing: 'linear' },
          { id: 'b', time: 2, value: 360, easing: 'linear' },
        ],
      },
    });
    expect(resolveLayer(l, 1)).toMatchObject({ gradientAngle: 180 });
  });
});

describe('masks', () => {
  const s = () => useEditor.getState();
  beforeEach(() => s().newDocument(400, 400, defaultBackground()));

  it('maskLayerIds lists only existing, non-self masks', () => {
    const doc = createDocument(100, 100);
    const a = createShapeLayer(doc, 'circle');
    const b = { ...createShapeLayer(doc, 'rect'), maskId: a.id };
    const c = { ...createShapeLayer(doc, 'rect'), maskId: 'missing' };
    const d = { ...createShapeLayer(doc, 'rect') };
    d.maskId = d.id;
    expect([...maskLayerIds({ ...doc, layers: [a, b, c, d] })]).toEqual([a.id]);
  });

  it('deleting a mask layer unmasks the layers that used it', () => {
    const circle = createShapeLayer(s().doc, 'circle');
    const photo = { ...createShapeLayer(s().doc, 'rect'), maskId: circle.id };
    s().addLayer(circle);
    s().addLayer(photo);
    s().removeLayers([circle.id]);
    expect(s().doc.layers).toHaveLength(1);
    expect(s().doc.layers[0].maskId).toBeNull();
  });

  it('duplicating a layer together with its mask keeps the pair linked; alone it shares the mask', () => {
    const circle = createShapeLayer(s().doc, 'circle');
    const photo = { ...createShapeLayer(s().doc, 'rect'), maskId: circle.id };
    s().addLayer(circle);
    s().addLayer(photo);
    s().duplicateLayers([circle.id, photo.id]);
    const [cCopy, pCopy] = s().selectedIds.map((id) => s().doc.layers.find((l) => l.id === id)!);
    expect(pCopy.maskId).toBe(cCopy.id);
    expect(s().doc.layers.find((l) => l.id === photo.id)!.maskId).toBe(circle.id);

    s().duplicateLayers([photo.id]);
    expect(s().doc.layers.find((l) => l.id === s().selectedIds[0])!.maskId).toBe(circle.id);
  });
});

describe('project: gradients & masks', () => {
  it('round-trips gradient fills on shapes and text, and masks', () => {
    let doc = createDocument(300, 300);
    const circle = createShapeLayer(doc, 'circle', {
      fillType: 'radial',
      gradientStops: [
        { offset: 0, color: '#ffffff' },
        { offset: 0.4, color: 'rgba(255,0,0,0.5)' },
        { offset: 1, color: '#0000ff' },
      ],
    });
    const text = createTextLayer(doc, 'SALE', { fillType: 'linear', gradientAngle: 180, maskId: circle.id, maskMode: 'outside' });
    doc = { ...doc, layers: [circle, text] };
    expect(parseProject(serializeProject(doc))).toEqual(doc);
  });

  it('defaults old files to solid fills and no mask, and repairs bad data', () => {
    const raw = {
      app: 'easy-motion-creator',
      version: 2,
      document: {
        width: 100,
        height: 100,
        layers: [
          { type: 'shape', id: 'a', fill: '#123456' },
          { type: 'shape', id: 'b', fillType: 'conic', gradientStops: [{ offset: 0, color: '#fff' }], maskId: 'b' },
          { type: 'text', id: 'c', text: 'x', fillType: 'linear', gradientStops: [{ offset: 3, color: '#f00' }, { offset: -1, color: '#00f' }, { color: 5 }], maskId: 'gone' },
          { type: 'shape', id: 'd', maskId: 'a', maskMode: 'sideways' },
        ],
      },
    };
    const [a, b, c, d] = parseProject(JSON.stringify(raw)).layers;
    expect(a).toMatchObject({ fillType: 'solid', fill: '#123456', maskId: null, maskMode: 'inside' });
    expect(a.type === 'shape' && a.gradientStops).toHaveLength(2);
    expect(b).toMatchObject({ fillType: 'solid', maskId: null }); // self-mask dropped, 1 stop → default stops
    expect(b.type === 'shape' && b.gradientStops).toHaveLength(2);
    expect(c).toMatchObject({ fillType: 'linear', maskId: null });
    expect(c.type === 'text' && c.gradientStops).toEqual([
      { offset: 0, color: '#00f' },
      { offset: 1, color: '#f00' },
    ]);
    expect(d).toMatchObject({ maskId: 'a', maskMode: 'inside' });
  });
});
