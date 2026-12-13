# How the features work

## Animation presets: `engine/animation.ts`
`computeAnimationState(layer, t, doc)` returns `{ dx, dy, scale, rotation, opacity }` offsets. It's deterministic in `t`, so scrubbing and exporting give identical frames.
- Categories: **periodic** (pulse, bounce, spin, blink, shake, wiggle, float) repeat at `speed` cycles/s. **Entrance / exit** (slide, zoom, scale + fade) take `1/speed` seconds.
- `loop`: `loop` repeats, `once` plays one cycle, `alternate` ping-pongs. `delay` is counted from the layer start.
- For a seamless GIF loop, periodic presets need a whole number of cycles in the layer's lifetime. The Properties panel warns about this and offers *Fit* (`fitSpeedToLifetime`).

## Keyframes: `engine/keyframes.ts`
- Tracks per property, with times relative to `startTime` (keyframes move with the layer).
- `evaluateTrack` holds before the first key and after the last, and eases between keys using the **earlier** key's easing (`hold` = step).
- The store auto-keys: once a property has a track, editing it writes or updates the keyframe at the playhead.
- UI: the ◇ toggles next to fields (`KeyframeControls.tsx`), the expandable timeline rows (`Timeline.tsx`), and the keyframe editor section, which appears whenever a keyframe is selected.

## Motion paths: `engine/motionPath.ts`
- A layer has a motion path when **both X and Y are keyframed**. The path's points are the positions at each distinct X/Y key time.
- `motionSmoothing` (0..1) blends the per-axis "raw" interpolation with a Catmull-Rom spline through the same points. Each segment keeps the timing and easing of its starting keyframe, including Hold. The spline's end points are mirrored, so the curve leaves the first point heading toward the second.
- `resolveLayer` applies it after the per-track evaluation. The preview and every export therefore follow the same curve.
- `simplifyMotionPath(layer, tolerancePx)` runs Ramer–Douglas–Peucker over the path points and rewrites X and Y keyed at the same times.
- UI:
  - The **Motion path** section in Properties: Raw path / Smooth curve, a Smoothness slider, Simplify with a tolerance, and "Animate Y too" when only one axis is keyed.
  - The dashed path drawn on the Stage for the single selected layer, with draggable key dots. Dragging a dot moves the playhead to that key, writes X and Y there (`setPathPoint`), and counts as one undo step.

## AI assistant: `src/ai/`
- **Enable AI** sits in the header. The chat sidebar appears to the left of the layers sidebar.
- The default model is SmolLM2-360M-Instruct. It uses q4f16 on WebGPU (about 270 MB) or q8 on WASM (about 365 MB), and the browser caches the files.
- Custom fine-tuned models can be used: a Hugging Face repo id, or `/models/<name>` served from `public/models/`.
- Actions: `create_shape`, `create_text`, `update`, `animate`, `move`, `keyframes`, `delete` and `canvas`.
  - Positions are **centre points**, either a word (`center`, `top-left`, `offscreen-right`, …) or `{x, y}`. Times are absolute seconds.
  - The executor converts these to top-left and layer-local times.
- Targets are resolved in this order: exact name, then group name, then `selected` / `it`, then geometry tags (`car wheels` means the round parts at the bottom of group "car"), then a partial name match.
  - Plural words act on every match.
  - When several layers `move` together, they keep their offsets from each other.
- **Speed**:
  - WebGPU (Chrome and Edge on most desktops) takes seconds per request.
  - Without WebGPU, the WASM fallback runs on CPU threads, which takes about 60–70 s per request on an 8-thread laptop CPU. That needs the page to be **cross-origin isolated**. Vite dev and preview send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` (`vite.config.ts`). **Configure the same two headers on your static host**, or WASM runs on a single thread and is several times slower.
  - Generation stops as soon as the JSON object closes.
  - The worker can cache the static prompt prefix (system prompt plus few-shot examples), but only for weight-only formats (q4, fp16). q8's dynamic activation quantisation gives different answers when the prompt is split.
- A layer has only one preset. A second looping effect, such as "spin and pulse", becomes keyframes instead.

## Fades
`fadeFactor(layer, t)` multiplies opacity linearly over `fadeIn` after the start and `fadeOut` before the end. It stacks with presets and keyframes.

## Gradients: `engine/gradient.ts`
`gradientGeometry(type, angle, w, h)` maps CSS angles onto the layer box, so a CSS `linear-gradient` preview matches the canvas. Radial gradients use radius `max(w, h) / 2`. The text gradient spans the whole text box.

## Masks (track mattes)
`layer.maskId` + `maskMode`. The mask layer isn't drawn; its *rendered alpha* (including its animation and fades) is the stencil. See the masking steps in [ARCHITECTURE.md](ARCHITECTURE.md). In the editor, selected masks are ghosted and are only clickable once selected.

## Transforms: `engine/transform.ts`
- `resizeLayer` / `resizeScaled`: resize in the layer's rotated frame. Shift keeps the ratio and Alt resizes from the centre. Text always scales uniformly (its font size changes). Image corners keep the ratio.
- Multi-selection: `GroupHandles` shows one bounding box. `scaleLayerToGroup` maps each layer's centre proportionally and scales its size along its own rotated axes. Selections containing text or images keep the ratio by default.
- Snapping (`engine/snapping.ts`): edges and centres of other layers and the canvas. Alt disables it.

## Groups: `engine/groups.ts`
- **Model**: `layer.groupId` + `doc.groups` (name, collapsed). One level deep. Members are contiguous in z-order.
- `groupLayers(doc, ids)`: makes a new group at the position of the top-most chosen layer, pulling layers out of other groups. Groups left empty are dropped.
- `restack(doc, id, op, selection)`: if the whole group is selected, the group moves as a block. A single member moves *within* its group. An ungrouped layer steps over whole groups.
- `placeLayers(doc, ids, insertAt, groupId?)`: Layers-panel drag & drop, into or out of groups.
- `remapGroups`: duplicating a whole group makes a new "… copy" group. Paste works the same way (`hooks/useKeyboardShortcuts.ts`).
- **Behaviour**:
  - Clicking on the canvas selects the whole group; double-click selects one member.
  - The marquee expands its selection to whole groups.
  - The group header's eye and lock buttons apply to every member.
  - Ctrl+G groups and Ctrl+Shift+G ungroups.
- Rendering ignores groups completely. They're an organisational and selection feature.

## SVG import: `lib/svgImport.ts` + `engine/pathData.ts`
1. `DOMParser` parses the file. An id map and a simple stylesheet are collected. The stylesheet supports `tag`, `.class`, `#id` and compound selectors, but no combinators.
2. The tree walk tracks the current transform matrix (root viewBox → viewport, `transform`, nested `<svg>`, `<use>` / `<symbol>`), inherited presentation styles (attributes < stylesheet < inline `style`) and multiplied group opacity.
3. Geometry elements (`path`, `rect` including rounded, `circle`, `ellipse`, `line`, `polyline`, `polygon`) are turned into path data:
   - `parsePath` normalises everything to absolute `M L C Z`; arcs and quadratics become cubics.
   - The path is transformed into viewport space and measured with exact curve bounds.
4. The whole viewport (or the artwork bounds when no size is declared) is fitted to 80% of the canvas and centred.
5. Each element becomes a `shape: 'path'` layer:
   - Its box is the path bounds plus half the stroke width; the path is stored relative to the bounds.
   - Fill and stroke carry over, including gradients. Linear gradient angles come from `x1, y1, x2, y2` and `gradientTransform`. Radial gradients become radial fills.
   - `fill-rule` is kept, and opacity values are multiplied together.
6. `<text>` becomes a text layer, positioned from the baseline anchor and `text-anchor`, and rotated around the anchor.
7. The toast reports what was skipped (`<image>`, filters, clip paths, masks). An SVG with nothing convertible, or with more than `MAX_SVG_LAYERS` (400) elements, imports as a plain image layer instead.

Path drawing: `tracePathData(ctx, d, hw, hh)` scales the cached, parsed path into the layer box. `getParsedPath` memoises parsing, so re-drawing every frame is cheap.

## Sidebar section toggles: `components/SectionToggles.tsx`
`sections: { layers, properties, mask, timing, animation }` lives in the store and is saved to `localStorage`. Only Layers and Properties are on by default. `PropertiesPanel` renders each section only when its toggle is on. The selected keyframe's editor always shows. The E2E helper `createDocument` turns every section on, unless you pass `defaultSections = true`.

## Keyboard shortcuts: `hooks/useKeyboardShortcuts.ts`
Which shortcuts are active depends on what has focus (`focusKind`): text fields keep their keys, sliders and selects keep the arrow keys, and Space always toggles playback. The full list is in `components/dialogs/ShortcutsDialog.tsx` (press `?` in the app).
