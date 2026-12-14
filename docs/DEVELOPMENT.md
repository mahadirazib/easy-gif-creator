# Development guide

## Requirements
- Node.js 20+ and npm
- **Git LFS** for the fine-tuned AI model (`public/models/easy-motion-lora/onnx/*.onnx`, ≈1 GB). Run `git lfs install` once before cloning. If you cloned without it, run `git lfs pull`. Without the real files, the default AI model can't load (the other models in the list still work).
- For E2E tests: `npx playwright install chromium`

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on http://localhost:5173 (builds the icon library first if needed) |
| `npm run build` | `tsc --noEmit` + production build into `dist/` (builds the icon library first if needed) |
| `SITE_URL=https://… npm run build` | Production build with the domain filled into the SEO tags (canonical, Open Graph, JSON-LD) plus `sitemap.xml`; see `seo()` in `vite.config.ts` |
| `npm run icons` | Rebuild `public/icons/` from the `@iconify-json/*` packages (~50 s; normally skipped while the package versions are unchanged) |
| `npm run preview` | Serve `dist/` |
| `npm run typecheck` | Type-check only |
| `npm test` | Vitest unit tests (jsdom) |
| `npm run test:e2e` | Playwright E2E tests |
| `npm run test:all` | Both |

## Tests

### Unit tests: `src/**/*.test.ts`
Vitest with jsdom. The tests cover the engine (geometry, transforms, keyframes, animation, gradients, groups, SVG path maths), the libs (project load/save, SVG import, GIF builder, MP4/MOV muxer) and the store. jsdom has no canvas: text measuring falls back to an estimate and hit-testing to box tests. Keep engine code working without a canvas.

### E2E tests: `e2e/*.spec.ts`
Playwright in headless Chromium against the real app. Every spec collects console errors and page errors (`trackErrors`) and **fails on any**. Useful helpers in `e2e/helpers.ts`:
- `createDocument`: also turns on every sidebar section; pass `defaultSections = true` to keep the defaults
- `fillNumber`, `layerItem`, `canvasPixel` (reads a document pixel from the stage), `canvasGeometry` (doc ↔ screen mapping)
- `dropFiles`, `downloadFrom`, `makePng`

Run modes:

```bash
CI=1 npx playwright test --retries=0        # production build on :4173 (what CI should run)
E2E_DEV=1 npx playwright test               # Vite dev server on :5174; React warnings also fail
E2E_DEV=1 E2E_PORT=5173 npx playwright test # reuse an already running `npm run dev`
npx playwright test e2e/scaling.spec.ts --repeat-each=3   # flakiness check
```

Vite refuses to start a second dev server for the same project. If `npm run dev` is already running, use `E2E_PORT=5173`, or run the production mode with `CI=1`.

Screenshots for visual checks are written to `test-results/screens/` (git-ignored).

## Conventions
- **Pure engine, thin UI**: put logic in `src/engine` (or `src/lib` for browser IO) and unit-test it. Components only wire UI to store actions.
- **Store updates**: always go through actions. For drags, call `pushHistory()` once, then `updateLayer(..., false)`. Pass a stable `historyKey` so repeated edits from one control count as one undo step.
- **Test ids**: every control gets a `data-testid`. Existing ids are a public contract for the E2E tests.
- **Styling**: Tailwind utilities. The theme colours (`bg-panel`, `border-edge`, `accent`, ...) are defined in `src/index.css`.
- **Errors**: show them with `toast(..., 'error')`. Never let an exception reach React (it would fail every E2E test).
- **Formatting**: 2 spaces, single quotes, trailing commas, wide lines. Match the file you're editing.

## Recipes

### Add a built-in shape
1. Add it to `ShapeKind` in `types/document.ts`.
2. Add a label in `SHAPE_LABELS` and `SHAPE_ORDER` (`engine/shapes.ts`), and draw it in `traceShape` (centred, inside `hw × hh`).
3. Add an icon in `SHAPE_ICONS` (`components/Toolbar.tsx`) and a name in `SHAPE_NAMES` (`engine/factory.ts`).
4. Hit-testing works automatically (it uses `traceShape`). Add a unit or E2E check.

### Add an animation preset
1. Add it to the `AnimationPreset` union.
2. Add it to `PRESETS` (label, description, category, default speed) and `PRESET_ORDER` in `engine/animation.ts`.
3. Implement it in `computeAnimationState`. Return offsets only; never mutate the layer.
4. Add a unit test in `engine/animation.test.ts`. Check that frame 0 and the last frame make a seamless loop for periodic presets.

### Add a keyframable property
Add it to the `KeyProp` union, `KEY_PROP_META` and `KEY_PROPS_BY_TYPE`. `resolveLayer` and auto-keying then work automatically. Put a `<KeyToggle layerId prop>` next to its field in the Properties panel.

### Add a persisted field
Follow the checklist in [DOCUMENT_MODEL.md](DOCUMENT_MODEL.md#adding-a-field-checklist).

### Add a sidebar section toggle
1. Add the id to `SidebarSection` and `DEFAULT_SECTIONS` (`store/editorStore.ts`).
2. Add an entry to `SECTION_META` (`components/SectionToggles.tsx`).
3. Gate the section in `PropertiesPanel.tsx` with `sections.<id>`, and add the id to `SECTIONS` in `e2e/helpers.ts`.

### Add an export format
See [EXPORT.md](EXPORT.md#adding-another-format).

## Debugging tips
- **The canvas looks wrong in both preview and export**: start at `renderFrame` / `drawLayer`. To compare, read pixels with `canvasPixel` in an E2E test.
- **Undo restores a strange state**: something mutated a doc object that was already in history. Look for in-place assignment on layers.
- **The dev server shows stale code after scripted edits**: some tools write files without triggering the watcher. `touch` the file, or restart `npm run dev`.
- **Group order looks scrambled**: run the doc through `normalizeGroups`, and check that the reorder went through `placeLayers` / `restack`.
