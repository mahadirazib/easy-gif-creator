# Document model & project files

Source of truth: `src/types/document.ts`. Defaults: `src/engine/factory.ts`. Loading and repair: `src/lib/project.ts`.

## GifDocument

| Field | Type | Notes |
| --- | --- | --- |
| `width`, `height` | number | Document pixels, 16–2000 |
| `background` | `{ type: 'color' \| 'transparent' \| 'image', color, image: dataURL \| null, fit: 'cover' \| 'contain' \| 'stretch' }` | An image background is drawn on top of its colour |
| `layers` | `Layer[]` | **Bottom → top** z-order |
| `groups` | `LayerGroup[]` | `{ id, name, collapsed }`. Membership is stored on `layer.groupId` |
| `duration` | seconds | 0.5–15 |
| `fps` | number | Preview and default export rate |
| `loop` | boolean | Preview loop and the default GIF loop setting |

## BaseLayer (all layer types)

| Field | Notes |
| --- | --- |
| `id`, `name`, `type` | `type`: `'shape' \| 'text' \| 'image'` |
| `x, y, width, height` | Top-left and size of the **un-rotated** box, document px |
| `rotation` | Degrees clockwise, around the box centre |
| `opacity` | 0..1 |
| `scale` | Static uniform scale around the centre (1 = 100%) |
| `visible`, `locked` | |
| `startTime`, `endTime` | Seconds. Visible while `start <= t < end` |
| `fadeIn`, `fadeOut` | Seconds. These stack on top of presets and keyframes |
| `animation` | `{ preset, speed, intensity, easing, loop, delay }`: see `engine/animation.ts` |
| `keyframes` | `Partial<Record<KeyProp, Keyframe[]>>`. Keyframe: `{ id, time (relative to startTime), value, easing \| 'hold' }` |
| `maskId`, `maskMode` | Track matte: another layer's id, and `'inside' \| 'outside'` |
| `groupId` | `LayerGroup.id` or null |
| `motionSmoothing` | 0..1. Used when both `x` and `y` are keyframed: 0 means the raw path (each axis straight between keys), 1 means a Catmull-Rom curve through the key positions. Values in between blend the two |

### ShapeLayer (`type: 'shape'`)
`shape` (`rect`, `roundRect`, `circle`, `triangle`, `star`, `polygon`, `heart`, `arrow`, `line`, `path`) · `fill`, `fillEnabled` · gradient fields (below) · `stroke`, `strokeWidth`, `strokeEnabled` · `cornerRadius` · `points`, `innerRatio` · `pathData`, `fillRule` · `drawStart`, `drawEnd`, `drawFill`.

- `pathData` holds absolute SVG path data (only `M L C Z` after import). It is **scaled to fill the box** (minus half the stroke width), so its own coordinate space doesn't matter. It's kept when you switch to another shape, so you can switch back. If `shape: 'path'` loads with empty `pathData`, it becomes `rect`.
- `drawStart` / `drawEnd` (0..1, default 0 / 1): line drawing. Only the stretch of the outline between them is stroked, per sub-path (`engine/strokeDraw.ts`). Both are keyframable. `drawFill` fades the fill in with the drawn share of the outline. Pen strokes are `path` shapes with only an outline.

### TextLayer (`type: 'text'`)
`text` (multi-line with `\n`), `fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `color`, gradient fields, `align`, `lineHeight`, `letterSpacing`, outline (`strokeEnabled`, `strokeColor`, `strokeWidth`), shadow (`shadowEnabled`, `shadowColor`, `shadowBlur`, `shadowOffsetX/Y`). The box size is **always measured automatically** (`refitText`). The W/H fields are not editable.

### ImageLayer (`type: 'image'`)
`src` (a data URL, so projects are self-contained), `naturalWidth`, `naturalHeight`.

### Gradient fields (shape + text)
`fillType: 'solid' | 'linear' | 'radial'`, `gradientStops: { offset 0..1, color }[]` (2–8, sorted), `gradientAngle` (CSS convention: 90° = left → right, keyframable). A solid fill uses `fill` (shapes) or `color` (text).

## Keyframable properties

`KEY_PROPS_BY_TYPE` in `engine/keyframes.ts`:
- shape: x, y, scale, rotation, opacity, fill, gradientAngle, stroke, strokeWidth, drawStart, drawEnd
- text: x, y, scale, rotation, opacity, color, gradientAngle, strokeColor, strokeWidth
- image: x, y, scale, rotation, opacity

Colours interpolate in RGBA. `resolveLayer(layer, t)` returns a copy of the layer with the tracks evaluated.

## Project file (`.json`)

```json
{ "app": "easy-motion-creator", "version": 2, "savedAt": "ISO date", "document": { ...GifDocument } }
```

- Files from before the rename (`"app": "easy-gif-creator"`) still open (`LEGACY_PROJECT_APPS`); new saves write `easy-motion-creator`.
- `PROJECT_VERSION = 2`. Files with a newer version are rejected. Older ones are migrated: v1 `fadeIn` / `fadeOut` presets become per-layer fades.
- `normalizeDocument` repairs everything else:
  - clamps numbers and fills in missing fields
  - drops invalid layers and regenerates duplicate ids
  - clears dangling masks
  - normalises groups: removes empty or unknown groups and makes members contiguous.
- **Additive fields don't need a version bump**, as long as `normalizeLayer` gives them a default.

## Adding a field: checklist

1. Add it to the type in `types/document.ts` (with a doc comment).
2. Give it a default in `engine/factory.ts` (`base()` for all layers, or `createShapeLayer` / `createTextLayer` / `createImageLayer`).
3. Read and validate it in `lib/project.ts` → `normalizeLayer` (or `normalizeDocument`).
4. If it affects drawing, handle it in `engine/renderer.ts` (and `engine/hitTest.ts` if it changes the shape).
5. If it should animate: add it to `KeyProp`, `KEY_PROP_META` and `KEY_PROPS_BY_TYPE`.
6. Add UI in `components/PropertiesPanel.tsx` with a `data-testid`.
7. Tests: a round-trip in `lib/project.test.ts`, plus engine / E2E tests as needed.
