import { describe, expect, it } from 'vitest';
import { createDocument } from '../engine/factory';
import type { ShapeLayer } from '../types/document';
import { iconSvg, searchIcons, type IconNames } from './icons';
import { svgToLayers } from './svgImport';

const lists: { prefix: string; names: IconNames }[] = [
  { prefix: 'lucide', names: { names: ['arrow-big-left', 'arrow-left', 'heart', 'heart-crack', 'heartbeat', 'house'], aliases: { home: 'house' } } },
  { prefix: 'mdi', names: { names: ['heart', 'heart-outline', 'home', 'sweetheart'], aliases: {} } },
];

describe('icon search', () => {
  it('ranks exact names, then prefixes, then whole words, then partial matches; earlier sets win ties', () => {
    const hits = searchIcons('heart', lists).map((h) => `${h.prefix}:${h.name}`);
    expect(hits.slice(0, 2)).toEqual(['lucide:heart', 'mdi:heart']);
    expect(hits).toContain('lucide:heartbeat');
    expect(hits.indexOf('mdi:sweetheart')).toBe(hits.length - 1);
  });

  it('matches every word in any order and finds icons by alias', () => {
    expect(searchIcons('left arrow', lists).map((h) => h.name)).toEqual(['arrow-left', 'arrow-big-left']);
    expect(searchIcons('home', lists).map((h) => `${h.prefix}:${h.name}`)).toEqual(['lucide:house', 'mdi:home']);
  });

  it('lists a set in its own order when there is no query, up to the limit', () => {
    expect(searchIcons('  ', lists).map((h) => `${h.prefix}:${h.name}`).slice(5, 8)).toEqual(['lucide:house', 'mdi:heart', 'mdi:heart-outline']);
    expect(searchIcons('', lists, 3).map((h) => h.name)).toEqual(['arrow-big-left', 'arrow-left', 'heart']);
  });
});

describe('icon SVG', () => {
  it('builds a standalone SVG in the chosen colour, with per-icon sizes', () => {
    expect(iconSvg('<path d="M0 0h24"/>', { width: 24, height: 24 }, '#ff0000')).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" color="#ff0000"><path d="M0 0h24"/></svg>');
    expect(iconSvg(['<path/>', 32, 16, 1, 2], { width: 24, height: 24 }, 'red"><script>')).toContain('viewBox="1 2 32 16" color="redscript"');
  });

  it('imports an outline icon as stroked shapes in the chosen colour, a third of the canvas', () => {
    const svg = iconSvg('<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2"><path d="M4 12h16"/><circle cx="12" cy="12" r="8"/></g>', { width: 24, height: 24 }, '#2563eb');
    const doc = createDocument(600, 600);
    const { layers } = svgToLayers(svg, doc, 0.35);
    expect(layers).toHaveLength(2);
    const ring = layers[1] as ShapeLayer;
    expect(ring).toMatchObject({ type: 'shape', strokeEnabled: true, stroke: '#2563eb', fillEnabled: false });
    expect(ring.width).toBeGreaterThan(130);
    expect(ring.width).toBeLessThanOrEqual(600 * 0.35);
  });
});
