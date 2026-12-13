import type {
  AnimationPreset,
  AnimationSettings,
  Background,
  Easing,
  GifDocument,
  GradientFill,
  GradientStop,
  ImageLayer,
  Keyframe,
  KeyframeEasing,
  KeyframeTracks,
  KeyProp,
  Layer,
  LayerGroup,
  LoopMode,
  ProjectFile,
  ShapeKind,
  ShapeLayer,
  TextLayer,
} from '../types/document';
import { PRESETS, defaultAnimation } from '../engine/animation';
import { EASINGS } from '../engine/easing';
import { KEY_PROPS_BY_TYPE, KEY_PROP_META, newKeyframeId, sortTrack } from '../engine/keyframes';
import { SHAPE_LABELS } from '../engine/shapes';
import { DEFAULT_DURATION, DEFAULT_FPS, FONT_FAMILIES, MAX_DOC_SIZE, MAX_DURATION, MIN_DOC_SIZE, MIN_DURATION, defaultGradient, newId } from '../engine/factory';
import { MAX_STOPS, MIN_STOPS, sortStops } from '../engine/gradient';
import { normalizeGroups } from '../engine/groups';

export const PROJECT_VERSION = 2;
export const PROJECT_APP = 'easy-motion-creator';
/** Earlier names of the app: their project files still open. */
export const LEGACY_PROJECT_APPS = ['easy-gif-creator'];

export class ProjectError extends Error {}

export function serializeProject(doc: GifDocument): string {
  const file: ProjectFile = {
    app: PROJECT_APP,
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    document: doc,
  };
  return JSON.stringify(file, null, 2);
}

/** Parses and validates a project file, filling in defaults for missing optional fields. */
export function parseProject(json: string): GifDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ProjectError('This file is not valid JSON.');
  }
  if (!isObj(raw)) throw new ProjectError('Unrecognised project file.');
  if ((raw.app !== PROJECT_APP && !LEGACY_PROJECT_APPS.includes(String(raw.app))) || !isObj(raw.document)) {
    throw new ProjectError('This JSON file is not an Easy Motion Creator project.');
  }
  if (typeof raw.version === 'number' && raw.version > PROJECT_VERSION) {
    throw new ProjectError('This project was saved with a newer version of the app.');
  }
  return normalizeDocument(raw.document);
}

export function normalizeDocument(d: Record<string, unknown>): GifDocument {
  const width = int(d.width, NaN);
  const height = int(d.height, NaN);
  if (!Number.isFinite(width) || !Number.isFinite(height)) throw new ProjectError('Project is missing canvas dimensions.');
  const duration = clampNum(num(d.duration, DEFAULT_DURATION), MIN_DURATION, MAX_DURATION);
  const layersRaw = Array.isArray(d.layers) ? d.layers : [];
  const seen = new Set<string>();
  const layers: Layer[] = [];
  for (const l of layersRaw) {
    const layer = normalizeLayer(l, duration);
    if (!layer) continue;
    if (seen.has(layer.id)) layer.id = newId();
    seen.add(layer.id);
    layers.push(layer);
  }
  // Masks must point at another existing layer.
  for (const layer of layers) {
    if (layer.maskId && (layer.maskId === layer.id || !seen.has(layer.maskId))) layer.maskId = null;
  }
  return normalizeGroups({
    width: clampNum(width, MIN_DOC_SIZE, MAX_DOC_SIZE),
    height: clampNum(height, MIN_DOC_SIZE, MAX_DOC_SIZE),
    background: normalizeBackground(d.background),
    layers,
    groups: normalizeGroupList(d.groups),
    duration,
    fps: clampNum(int(d.fps, DEFAULT_FPS), 1, 50),
    loop: bool(d.loop, true),
  });
}

function normalizeGroupList(g: unknown): LayerGroup[] {
  if (!Array.isArray(g)) return [];
  const out: LayerGroup[] = [];
  const ids = new Set<string>();
  for (const raw of g) {
    if (!isObj(raw) || typeof raw.id !== 'string' || !raw.id || ids.has(raw.id)) continue;
    ids.add(raw.id);
    out.push({ id: raw.id, name: str(raw.name, 'Group'), collapsed: bool(raw.collapsed, false) });
  }
  return out;
}

function normalizeBackground(b: unknown): Background {
  const o = isObj(b) ? b : {};
  const type = oneOf(o.type, ['color', 'transparent', 'image'] as const, 'color');
  const image = typeof o.image === 'string' && o.image ? o.image : null;
  return {
    type: type === 'image' && !image ? 'color' : type,
    color: str(o.color, '#ffffff'),
    image,
    fit: oneOf(o.fit, ['cover', 'contain', 'stretch'] as const, 'cover'),
  };
}

function normalizeKeyframes(k: unknown, type: Layer['type']): KeyframeTracks {
  const out: KeyframeTracks = {};
  if (!isObj(k)) return out;
  const easings = [...Object.keys(EASINGS), 'hold'] as KeyframeEasing[];
  for (const prop of KEY_PROPS_BY_TYPE[type]) {
    const raw = k[prop];
    if (!Array.isArray(raw)) continue;
    const isColor = KEY_PROP_META[prop as KeyProp].kind === 'color';
    const track: Keyframe[] = [];
    const ids = new Set<string>();
    for (const kf of raw) {
      if (!isObj(kf) || typeof kf.time !== 'number' || !Number.isFinite(kf.time)) continue;
      const value = isColor ? (typeof kf.value === 'string' && kf.value ? kf.value : null) : typeof kf.value === 'number' && Number.isFinite(kf.value) ? kf.value : null;
      if (value === null) continue;
      let id = typeof kf.id === 'string' && kf.id ? kf.id : newKeyframeId();
      if (ids.has(id)) id = newKeyframeId();
      ids.add(id);
      track.push({ id, time: kf.time, value, easing: oneOf(kf.easing, easings, 'easeInOut') });
    }
    if (track.length) out[prop] = sortTrack(track);
  }
  return out;
}

function normalizeGradient(l: Record<string, unknown>, from: string, to: string): GradientFill {
  const def = defaultGradient(from, to);
  const stops: GradientStop[] = [];
  if (Array.isArray(l.gradientStops)) {
    for (const st of l.gradientStops) {
      if (!isObj(st) || typeof st.color !== 'string' || !st.color) continue;
      stops.push({ offset: clampNum(num(st.offset, 0), 0, 1), color: st.color });
      if (stops.length === MAX_STOPS) break;
    }
  }
  return {
    fillType: oneOf(l.fillType, ['solid', 'linear', 'radial'] as const, 'solid'),
    gradientStops: stops.length >= MIN_STOPS ? sortStops(stops) : def.gradientStops,
    gradientAngle: num(l.gradientAngle, def.gradientAngle),
  };
}

function normalizeAnimation(a: unknown): AnimationSettings {
  const o = isObj(a) ? a : {};
  const def = defaultAnimation();
  return {
    preset: oneOf(o.preset, Object.keys(PRESETS) as AnimationPreset[], def.preset),
    speed: clampNum(num(o.speed, def.speed), 0.05, 20),
    intensity: clampNum(num(o.intensity, def.intensity), 0, 10),
    easing: oneOf(o.easing, Object.keys(EASINGS) as Easing[], def.easing),
    loop: oneOf(o.loop, ['loop', 'once', 'alternate'] as LoopMode[], def.loop),
    delay: clampNum(num(o.delay, 0), 0, MAX_DURATION),
  };
}

function normalizeLayer(l: unknown, duration: number): Layer | null {
  if (!isObj(l)) return null;
  const type = l.type;
  if (type !== 'shape' && type !== 'text' && type !== 'image') return null;
  const startTime = clampNum(num(l.startTime, 0), 0, duration);
  const endTime = clampNum(num(l.endTime, duration), startTime, duration);
  // v1 projects had Fade In / Fade Out as presets; they're now per-layer fades.
  const rawAnim = isObj(l.animation) ? l.animation : {};
  const legacyFade = rawAnim.preset === 'fadeIn' || rawAnim.preset === 'fadeOut' ? rawAnim.preset : null;
  const legacyFadeSecs = legacyFade ? 1 / clampNum(num(rawAnim.speed, 1), 0.05, 20) : 0;
  const animation = normalizeAnimation(legacyFade ? { ...rawAnim, preset: 'none' } : rawAnim);
  const baseLayer = {
    id: typeof l.id === 'string' && l.id ? l.id : newId(),
    name: str(l.name, type),
    x: num(l.x, 0),
    y: num(l.y, 0),
    width: Math.max(1, num(l.width, 100)),
    height: Math.max(1, num(l.height, 100)),
    rotation: num(l.rotation, 0),
    opacity: clampNum(num(l.opacity, 1), 0, 1),
    scale: clampNum(num(l.scale, 1), 0, 100),
    visible: bool(l.visible, true),
    locked: bool(l.locked, false),
    startTime,
    endTime: endTime > startTime ? endTime : duration,
    fadeIn: clampNum(num(l.fadeIn, legacyFade === 'fadeIn' ? legacyFadeSecs : 0), 0, MAX_DURATION),
    fadeOut: clampNum(num(l.fadeOut, legacyFade === 'fadeOut' ? legacyFadeSecs : 0), 0, MAX_DURATION),
    animation,
    keyframes: normalizeKeyframes(l.keyframes, type),
    maskId: typeof l.maskId === 'string' && l.maskId ? l.maskId : null,
    maskMode: oneOf(l.maskMode, ['inside', 'outside'] as const, 'inside'),
    groupId: typeof l.groupId === 'string' && l.groupId ? l.groupId : null,
    motionSmoothing: clampNum(num(l.motionSmoothing, 0), 0, 1),
  };
  if (type === 'shape') {
    const pathData = typeof l.pathData === 'string' ? l.pathData : '';
    const kind = oneOf(l.shape, Object.keys(SHAPE_LABELS) as ShapeKind[], 'rect');
    const shape: ShapeLayer = {
      ...baseLayer,
      type: 'shape',
      // A path without outline data can't be drawn: fall back to a rectangle.
      shape: kind === 'path' && !pathData ? 'rect' : kind,
      pathData,
      fillRule: oneOf(l.fillRule, ['nonzero', 'evenodd'] as const, 'nonzero'),
      fill: str(l.fill, '#ef4444'),
      fillEnabled: bool(l.fillEnabled, true),
      ...normalizeGradient(l, '#f97316', '#db2777'),
      stroke: str(l.stroke, '#111827'),
      strokeWidth: clampNum(num(l.strokeWidth, 0), 0, 500),
      strokeEnabled: bool(l.strokeEnabled, false),
      cornerRadius: Math.max(0, num(l.cornerRadius, 0)),
      points: clampNum(int(l.points, 5), 3, 50),
      innerRatio: clampNum(num(l.innerRatio, 0.45), 0.1, 0.95),
      drawStart: clampNum(num(l.drawStart, 0), 0, 1),
      drawEnd: clampNum(num(l.drawEnd, 1), 0, 1),
      drawFill: bool(l.drawFill, false),
    };
    return shape;
  }
  if (type === 'text') {
    const text: TextLayer = {
      ...baseLayer,
      type: 'text',
      text: typeof l.text === 'string' ? l.text : '',
      fontFamily: str(l.fontFamily, FONT_FAMILIES[0]),
      fontSize: clampNum(num(l.fontSize, 32), 1, 1000),
      fontWeight: clampNum(int(l.fontWeight, 400), 100, 900),
      fontStyle: oneOf(l.fontStyle, ['normal', 'italic'] as const, 'normal'),
      color: str(l.color, '#000000'),
      ...normalizeGradient(l, '#6366f1', '#ec4899'),
      align: oneOf(l.align, ['left', 'center', 'right'] as const, 'center'),
      lineHeight: clampNum(num(l.lineHeight, 1.2), 0.5, 5),
      letterSpacing: clampNum(num(l.letterSpacing, 0), -50, 200),
      strokeEnabled: bool(l.strokeEnabled, false),
      strokeColor: str(l.strokeColor, '#ffffff'),
      strokeWidth: clampNum(num(l.strokeWidth, 0), 0, 200),
      shadowEnabled: bool(l.shadowEnabled, false),
      shadowColor: str(l.shadowColor, 'rgba(0,0,0,0.5)'),
      shadowBlur: clampNum(num(l.shadowBlur, 0), 0, 200),
      shadowOffsetX: num(l.shadowOffsetX, 0),
      shadowOffsetY: num(l.shadowOffsetY, 0),
    };
    return text;
  }
  if (typeof l.src !== 'string' || !l.src) return null;
  const image: ImageLayer = {
    ...baseLayer,
    type: 'image',
    src: l.src,
    naturalWidth: Math.max(1, num(l.naturalWidth, baseLayer.width)),
    naturalHeight: Math.max(1, num(l.naturalHeight, baseLayer.height)),
  };
  return image;
}

// ---- small validators -------------------------------------------------------

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function int(v: unknown, fallback: number): number {
  const n = num(v, fallback);
  return Number.isFinite(n) ? Math.round(n) : n;
}
function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.length > 0 ? v : fallback;
}
function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}
function clampNum(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}
function oneOf<T extends string>(v: unknown, options: readonly T[], fallback: T): T {
  return typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : fallback;
}
