import { describe, expect, it } from 'vitest';
import { parseProject, ProjectError, serializeProject } from './project';
import { createDocument, createImageLayer, createShapeLayer, createTextLayer } from '../engine/factory';
import { presetSettings } from '../engine/animation';
import type { GifDocument } from '../types/document';

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function sampleDoc(): GifDocument {
  let doc = createDocument(500, 500, { type: 'image', color: '#000000', image: PNG_1PX, fit: 'cover' });
  const circle = createShapeLayer(doc, 'circle', { fill: '#ff0000' });
  doc = { ...doc, layers: [circle] };
  const ring = createShapeLayer(doc, 'circle', { fillEnabled: false, strokeEnabled: true, strokeWidth: 12, stroke: '#ffcc00', startTime: 0.5, endTime: 2.5 });
  ring.animation = presetSettings('spin', 2);
  doc = { ...doc, layers: [circle, ring] };
  const text = createTextLayer(doc, '75% OFF', { color: '#ffffff', fontSize: 48 });
  text.animation = presetSettings('pulse', 3);
  const img = createImageLayer(doc, PNG_1PX, 1, 1);
  return { ...doc, duration: 3, fps: 20, loop: false, layers: [img, circle, ring, text] };
}

describe('project serialization', () => {
  it('round-trips a document exactly', () => {
    const doc = sampleDoc();
    const restored = parseProject(serializeProject(doc));
    expect(restored).toEqual(doc);
  });

  it('writes a self-describing envelope', () => {
    const json = JSON.parse(serializeProject(sampleDoc()));
    expect(json.app).toBe('easy-gif-creator');
    expect(json.version).toBe(2);
    expect(typeof json.savedAt).toBe('string');
    expect(json.document.layers).toHaveLength(4);
  });

  it('rejects invalid JSON and foreign files', () => {
    expect(() => parseProject('{nope')).toThrow(ProjectError);
    expect(() => parseProject(JSON.stringify({ hello: 'world' }))).toThrow(/not an Easy GIF Creator project/);
    expect(() => parseProject(JSON.stringify({ app: 'easy-gif-creator', version: 99, document: {} }))).toThrow(/newer version/);
  });

  it('fills in defaults and drops unusable layers', () => {
    const doc = parseProject(
      JSON.stringify({
        app: 'easy-gif-creator',
        version: 1,
        document: {
          width: 300,
          height: 250,
          layers: [
            { type: 'shape', id: 'a' },
            { type: 'image' }, // no src → dropped
            { type: 'bogus' },
            { type: 'text', id: 'a', text: 'Hi', endTime: 999, animation: { preset: 'nope' } },
          ],
        },
      }),
    );
    expect(doc.width).toBe(300);
    expect(doc.background.type).toBe('color');
    expect(doc.layers).toHaveLength(2);
    expect(doc.layers[0].id).toBe('a');
    expect(doc.layers[1].id).not.toBe('a'); // duplicate id regenerated
    expect(doc.layers[1].endTime).toBe(doc.duration);
    expect(doc.layers[1].animation.preset).toBe('none');
  });

  it('requires dimensions', () => {
    expect(() => parseProject(JSON.stringify({ app: 'easy-gif-creator', version: 1, document: { layers: [] } }))).toThrow(/dimensions/);
  });
});
