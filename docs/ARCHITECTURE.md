# Architecture

## Big picture

```
            ┌──────────────── React UI (src/components) ────────────────┐
 user ───▶  │ Toolbar · Stage (canvas + SVG overlay) · LayersPanel ·    │
            │ PropertiesPanel · Timeline · dialogs · SectionToggles      │
            └───────────────┬───────────────────────────▲───────────────┘
                 actions    │                           │ selectors (useEditor)
            ┌───────────────▼───────────────────────────┴───────────────┐
            │ Zustand store (src/store/editorStore.ts)                  │
            │  doc: GifDocument  ·  selection  ·  history (snapshots)   │
            │  playback time  ·  tool  ·  zoom  ·  dialogs  ·  sections │
            └───────────────┬───────────────────────────────────────────┘
                            │ doc + t
            ┌───────────────▼───────────────┐      ┌─────────────────────────┐
            │ engine/renderer renderFrame() │ ───▶ │ Stage <canvas> (preview)│
            │  resolveLayer (keyframes)     │      └─────────────────────────┘
            │  computeAnimationState        │      ┌─────────────────────────┐
            │  masks · gradients · shapes   │ ───▶ │ lib/exportGif  → worker │ .gif
            └───────────────────────────────┘      │ lib/exportVideo → muxer │ .mp4 / .mov
                                                   └─────────────────────────┘
```

## Layers of the codebase

| Folder | Role | May depend on |
| --- | --- | --- |
| `src/types` | Persisted data model, types only | nothing |
| `src/engine` | Pure logic: geometry, rendering, animation, keyframes, groups, SVG path maths | `types`. Canvas only through the ctx it receives (plus a lazily created hit-test / measure canvas) |
| `src/lib` | Browser IO and encoders: files, project JSON, SVG import, GIF builder, video export, ISO-BMFF muxer | `types`, `engine` |
| `src/workers` | Web Worker entry points: GIF encoding, and the AI model (`ai.worker.ts`, the only importer of Transformers.js) | `lib`, `ai/protocol` |
| `scripts/build-icons.mjs` | Writes the free icon sets (`@iconify-json/*` dev dependencies) into `public/icons/` as name lists + chunks; runs before `dev` / `build` | node only |
| `src/ai` | AI assistant: action schema (zod), prompt, canvas context, JSON repair, executor, keyword fallback, worker lifecycle (`aiStore`) | `types`, `engine`, `lib`, `store` (only `aiStore` touches the store) |
| `src/store` | Zustand store + async actions | `types`, `engine`, `lib` |
| `src/hooks` | Global keyboard shortcuts, playback clock | `store`, `engine` |
| `src/components` | React UI | everything above |

Keep `engine` free of React and of the store. That's what makes it unit-testable and usable in workers.

## Key modules

### Rendering: `engine/renderer.ts`
`renderFrame(ctx, doc, t, { scale, hiddenIds, ghostMaskIds })`:
1. Clears, applies `scale` (output px per document px) and clips to the document rect.
2. Draws the background (colour / image with cover · contain · stretch, or nothing when transparent).
3. For each layer, bottom → top:
   - Mask layers (referenced by another layer's `maskId`) are **skipped**. The editor can ghost them at 35% while they're selected.
   - Layers outside `[startTime, endTime)` are skipped.
   - A masked layer is drawn into scratch canvas A and its mask into scratch canvas B. They are combined with `destination-in` (show inside) or `destination-out` (cut out), and the result is composited.
   - `drawAnimated`: `resolveLayer` (keyframes) → `computeAnimationState` (preset offsets / scale / rotation / opacity) → static `scale` → fades → `drawLayer`.
4. `drawLayer` translates to the box centre, rotates, scales, then draws a shape (`traceShape` + gradient / solid fill + stroke), text (multi-line, letter spacing, outline, shadow, gradient) or an image.

### State: `store/editorStore.ts`
- A single store. `mutate(fn, historyKey)` pushes a history snapshot (unless `historyKey === false`), then replaces `doc`.
- `patchLayer` sends edits to keyframed properties into keyframes at the playhead, and re-measures text boxes when text styling changes.
- Grouping and z-order actions call pure functions from `engine/groups.ts`.
- UI-only state (zoom, dialogs, toasts, `sections` visibility) lives in the same store but is not part of history. `sections` is saved to `localStorage` (`easy-motion-creator:sections`).

### Canvas interaction: `components/Stage.tsx`
- The `<canvas>` shows `renderFrame` at `zoom × devicePixelRatio`. An absolutely positioned `<svg>` draws the overlays: selection outlines, handles, the group box, snap guides, the marquee and the draw preview.
- Pointer handling is a small state machine, `DragState`: `move`, `resize`, `rotate`, `groupResize`, `marquee`, `draw`. Pressing or releasing Shift/Alt mid-drag replays the last pointer position.
- Hit-testing (`engine/hitTest.ts`) tests the real shape geometry with `isPointInPath` / `isPointInStroke`, honouring the even-odd rule for SVG paths.
- Clicking a grouped layer selects the whole group (`expandToGroups`). Double-clicking selects just that member.
- Resize maths is in `engine/transform.ts`: rotated frames, keep-ratio, from-centre and group scaling.

### Export: `lib/exportGif.ts`, `lib/exportVideo.ts`, `lib/isoMuxer.ts`
See [EXPORT.md](EXPORT.md).

### Import: `store/actions.ts`, `lib/svgImport.ts`
Image files become image layers. SVG files go through `svgToLayers` first and become path / text layers grouped under the file name. The fallback is a plain image. Project JSON goes through `parseProject` → `normalizeDocument`.

### Icon library: `lib/icons.ts`, `components/dialogs/IconLibraryDialog.tsx`
Icons are static files, never bundled. `public/icons/sets.json` lists the sets; `<set>/names.json` holds the sorted names (+ aliases); `<set>/<n>.json` holds the drawings in chunks of 100 in name order (icon *i* is in chunk ⌊i/100⌋). The modal fetches the set list and name lists when it opens, searches them in memory (`searchIcons`, pure), and each result tile fetches its chunk only when it scrolls into view. A picked icon is turned into shape layers by the SVG importer (`addIcon` in `store/actions.ts`), so it's fully editable. `public/.htaccess` sets caching / compression for Apache hosting.

### Line drawing and the pen: `engine/strokeDraw.ts`, `engine/freehand.ts`
`renderer.drawShape` strokes only `drawStart…drawEnd` of each sub-path when an outline is trimmed: the outline is flattened once to measured polylines (cached by geometry) and each sub-path is cut at the same share, so every part of an icon draws together. Untrimmed outlines still use the exact path. `drawPresetPatch` builds the Draw on / off / on & off / trace keyframes. The pen tool collects pointer samples in `Stage`, then `freehandLayer` thins them (RDP) and fits a Catmull-Rom curve into a `path` shape. Point editing (`engine/pathEdit.ts`, pure) works on anchors + handles in layer-local pixels; `store/pathEditActions.ts` holds the commands shared by `Stage` (drags), `PathEditBar` and the keyboard hook; `pathEdit` in the store says which layer is being edited.

### AI assistant: `src/ai/*`, `workers/ai.worker.ts`, `components/AiPanel.tsx`
Off by default. **While off, nothing AI-related loads**: there's no worker, no model and no Transformers.js, and zod plus the pipeline live in a lazy `pipeline` chunk. Turning it on spawns `ai.worker.ts`. That worker loads the model (WebGPU, falling back to WASM) and reports download progress. Turning it off calls `worker.terminate()`, which frees the whole heap.

A request goes through these steps:
1. `context.ts` builds the canvas summary, one line per layer, with geometry tags for SVG parts such as `round`, `bottom` and `wheel`.
2. `prompt.ts` adds the system prompt and few-shot examples.
3. The worker generates text.
4. `parse.ts` extracts and repairs the JSON and validates each action with zod. Bad actions are dropped one at a time.
5. `rules.ts` is the keyword fallback, used only if the model returned no usable action.
6. `execute.ts` applies the actions as a pure function, doc in and doc out, and `commitDoc` stores the result as one undo step.

E2E tests replace the model with `window.__aiMock`. `ai-training/` is the optional LoRA pipeline; it is not part of the build.

## Invariants (tests rely on these)

1. **Preview = export**: same renderer, same frame times (`frameTimes`, `snapToFrame`).
2. **The document is JSON-serialisable** and is fully normalised by `lib/project.ts` on load. Unknown or invalid data is repaired, never thrown, except for missing dimensions or the wrong app.
3. **History snapshots are whole documents.** Never mutate a `doc` that might already be in history.
4. **Group members are contiguous** in `doc.layers`, there are no empty groups, and there's no `groupId` pointing at a missing group (`normalizeGroups`).
5. **Mask references are valid**: never self, never dangling. Duplicating a layer together with its mask re-points the copy at the copied mask.
6. **Keyframe times are relative to the layer start** and sorted. At most one keyframe per frame per property.
7. **Layer `x, y, width, height` is the un-rotated box.** Rotation is around its centre. Static `scale` and animation scale also apply around the centre (`scaledBox`).
