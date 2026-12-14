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

## Line drawing: `engine/strokeDraw.ts`
- Shapes have `drawStart` / `drawEnd` (0..1): only that stretch of the outline is stroked. Both are keyframable ("Draw start" / "Draw end" in the timeline).
- The outline is flattened to polylines once (curves, ellipses and `arcTo` corners sampled to ~3 px) and cached by geometry. Each sub-path is trimmed to the same share, so all parts of an icon draw at once. Canvas dashes can't do this: they restart on every sub-path.
- *Properties → Line drawing* has one-click presets that write the keyframes: **Draw on**, **Draw off** (ends at the layer's end), **Draw on & off**, **Trace** (a quarter-length segment laps the outline), and **Clear**.
  - With several shapes (or an icon group) selected, the preset applies to all of them, each starting **Stagger** seconds after the previous one.
  - A shape without an outline gets one in its fill colour, and **Reveal the fill** fades the fill in with the drawn share.
- Line drawing doesn't use the layer's preset slot, so a shape can draw itself and wiggle.

## Pen tool: `engine/freehand.ts`, point editing: `engine/pathEdit.ts`
- **P** or the pencil button. Drag on the canvas to draw; each stroke becomes its own `path` shape with only an outline (one undo step). The pen stays active until Esc or **Done**.
- The options bar sets colour, width and **Smoothing**: samples closer than 0.75 px are dropped, RDP thins the rest (0.3 px to 4 px tolerance), and a Catmull-Rom spline (as cubic Béziers) joins them. 0% keeps straight segments.
- The layer box is the curve's exact bounds plus half the stroke on each side, so the drawing doesn't shift when it becomes a layer.
- **Point editing** (Illustrator-style) works on any `path` shape: pen drawings, imported SVG parts and icon parts. Start it with **Edit points** (pen bar or Properties), **A**, **Enter** or a double-click (a grouped part needs two: the first picks it). The bar above the canvas has four modes:
  - **Select (A)**: click / Shift-click / box-select points, drag points or a whole side, drag Bézier handles. On a smooth point both handles turn together; **Alt** moves one handle alone (a corner). Arrows nudge (Shift ×10), Ctrl+A selects all.
  - **Add (+)**: click a side to insert a point (de Casteljau split, so the curve keeps its shape); keep dragging to move it.
  - **Remove (−)**: click a point to remove it; its neighbours join directly.
  - **Convert (Shift+C)**: click toggles corner ↔ smooth; dragging from a point pulls out symmetric handles.
  - **Delete** removes the selected points *and the sides touching them*, so the path opens or splits there. When nothing is left, the layer is removed.
  - Enter / Done finishes. Esc steps back: mode → point selection → leave editing.
- How it works: the path is turned into sub-paths of anchors with in / out handles in layer-local pixels (`layerSubPaths`), edited, and written back by `applySubPaths`. That refits the box around the new outline and moves it so untouched points stay exactly where they were, even on rotated or scaled layers. Keyframed X / Y tracks are shifted with the box instead of gaining a keyframe. Each drag or click is one undo step.

## Icon library: `lib/icons.ts`, `scripts/build-icons.mjs`
- **K** or the smiley button opens the modal. Search across ~76,000 free icons in 14 sets (Lucide, Tabler, Phosphor, Material Design Icons, Material Symbols, Fluent, Heroicons, Bootstrap, Remix, Carbon, Font Awesome 6 Solid / Regular / Brands, Simple Icons), filter by set, pick a colour, click to add.
- Ranking: exact name, then names starting with the query, then names containing every word as a whole part ("arrow left" finds `arrow-big-left`), then partial matches. Aliases count as their icon. Earlier sets win ties.
- Nothing is in the JS bundle. See *Icon library* in ARCHITECTURE.md for the file layout. The icons become editable shape layers (grouped when there are several parts) at about a third of the canvas.
- Font Awesome is CC BY 4.0: the modal footer says to credit it. The other sets are MIT, ISC, Apache 2.0 or CC0.
- Hosting: `public/.htaccess` (copied to `dist/`) enables compression and caching for Apache, and sends the cross-origin isolation headers the AI uses.

## AI assistant: `src/ai/`
- **Enable AI** sits in the header. The chat sidebar appears to the left of the layers sidebar.
- The default model is **Easy Motion AI** (`/models/easy-motion-lora`): SmolLM2-360M fine-tuned with `ai-training/` and shipped with the app in `public/models/` (Git LFS). It uses q4f16 on WebGPU (about 270 MB; q4 when the GPU lacks fp16) or q8 on WASM (about 365 MB), and the browser caches the files. It gets no few-shot examples (it was trained without them), so prompts are short.
- The list also has the base SmolLM2-360M-Instruct (3 examples) and Qwen2.5-0.5B (4 examples), loaded from Hugging Face. Models are picked from the list only (`AI_MODELS` in `src/ai/models.ts`); there is no free-text model field.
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
- **Animation priority** (in the system prompt and the LoRA data): 1) a matching effect (preset, fade or line drawing); 2) only if none fits, `move` with `via` points or `keyframes` (with `repeat`); 3) if the editor can't do it (sound, 3D, filters…), say so in `reply` and leave it out. A reply with no actions is shown as the model's explanation.
- **Icons**: `create_icon` names an icon ("rocket"). Before executing, the pipeline searches the icon library (`resolveIcons`) and hands the SVG to the pure executor, which imports it as shapes and groups them under the icon's name.
- **Line drawing** effects `drawOn`, `drawOff`, `drawOnOff`, `trace` animate shape outlines (icon parts are staggered by 0.1 s). Keyframes can use `drawStart` / `drawEnd`; a filled shape gets an outline first.
- **Word mapping** (`src/ai/vocabulary.ts`): the one place for wording. It holds:
  - the phrases for each effect, shape and position
  - the "outline only" phrases ("no fill", "only strokes", "hollow"…)
  - create verbs, words that are never icons, typos, and action and key aliases.

  The schema's synonym tables, the keyword rules, the typo fixer and the LoRA generator are all built from it. Adding a phrase there is enough: the first word's inflections (spins, spinning…) are generated automatically. Then add a test in `ai.test.ts`.
- **Objects and outlines**:
  - Anything to "draw / add" that isn't a built-in shape ("draw a tree") is looked up as an icon. A model's `create_shape` with `shape:"tree"` becomes `create_icon`.
  - `outline: true` on `create_shape`, `create_icon` or `update` removes the fill and keeps a stroke. Models' `fill:"none"`, `style:"outline"`, `no_fill:true` and similar are mapped to it.
- **Request clean-up** (`src/ai/text.ts`):
  - Misspelt words are fixed before the model or the rules see them ("wigle" becomes "wiggle", "stokes" becomes "strokes"). There are two lists in `vocabulary.ts`: `TYPOS` holds exact misspellings, and `TYPO_TARGETS` holds words that are fixed when a word is one letter away from them. `NOT_TYPOS` lists real words that are never changed.
  - Quoted text ("…", “…” or '…') is masked while the request is parsed, so its words never count as effects, colours or clause breaks.
- **Text**:
  - Quoted text in an add request becomes a `create_text`, named after the text. `size` takes a word (`small`, `medium`, `large` = 6, 10 or 16% of the shorter canvas side) or px.
- **Create cross-check** (`alignCreates` in `rules.ts`). Small models copy their few-shot examples: an extra circle, "bottom" instead of "center", or a shape instead of quoted text. So what the model creates is checked against what the keyword rules read from the request:
  - If the counts or kinds of created layers differ, the rules plan is used. The exception is a request with a number word such as "three stars".
  - Otherwise the rules' text, shape, colour and position win. The model's name is kept, so its later actions still find the layer.
  - When the model created a layer but forgot the effect the user asked for, an `animate` action is added for it.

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
