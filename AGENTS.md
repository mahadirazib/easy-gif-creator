# AGENTS.md: context for developers and AI coding agents

Easy Motion Creator (`easy-motion-creator`, formerly *Easy GIF Creator*) is a **100% client-side** motion-graphics editor that exports GIF, MP4 and transparent MOV: React 19 + TypeScript + Vite, with Zustand for state and Canvas 2D for rendering. There's no backend. Everything (rendering, GIF / MP4 / MOV encoding, SVG import, project files) runs in the browser.

Read this file first, then the doc that matches your task:

| Doc | What's in it |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Module map, data flow, render pipeline, the invariants that must not break |
| [docs/DOCUMENT_MODEL.md](docs/DOCUMENT_MODEL.md) | Every persisted type and field, project file format, how to add a field safely |
| [docs/FEATURES.md](docs/FEATURES.md) | How each feature works internally: animation, keyframes, masks, gradients, groups, SVG import, transforms |
| [docs/EXPORT.md](docs/EXPORT.md) | GIF, MP4 and transparent MOV export pipelines and the hand-written MP4/MOV muxer |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Setup, scripts, testing (unit + E2E), conventions, step-by-step recipes |
| [README.md](README.md) | User-facing feature list |

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # Vitest unit tests (jsdom)
npm run build        # tsc + vite build
npx playwright install chromium   # once
CI=1 npx playwright test          # E2E against a production build (port 4173)
```

## The twelve things to know before changing code

1. **One renderer for everything.** `renderFrame(ctx, doc, t)` in `src/engine/renderer.ts` draws the editor preview *and* every exported frame (GIF, MP4, MOV). Never special-case export rendering. If something looks wrong in an export, it's wrong in the preview too.
2. **The document is plain, serialisable data** (`src/types/document.ts`). It is saved as JSON as-is. Every new field needs a default in `engine/factory.ts` *and* normalisation in `lib/project.ts` (old files don't have it).
3. **Immutability + snapshots.** The store (`src/store/editorStore.ts`) replaces the `doc` object on every change. Undo/redo stores whole `doc` snapshots. Never mutate `doc` or layers in place. Use the store actions.
4. **History for drags:** call `pushHistory()` once at drag start, then `updateLayer(id, patch, false)` (`false` = don't record) on every move. That makes one drag one undo step. Repeated edits from one control are merged into a single undo step by a `historyKey` (800 ms window).
5. **Keyframes override static values.** Use `resolveLayer(layer, t)` to get a layer's values at time `t`. Editing a keyframed property through `updateLayer` writes a keyframe at the playhead automatically (`patchLayer` in the store). Keyframe times are **relative to the layer's `startTime`**.
6. **Time is frame-snapped.** `currentTime` is always `floor(t·fps)/fps` (`snapToFrame`). Exports render exactly `frameTimes(duration, fps)`.
7. **Groups are flat and contiguous.** `layer.groupId` + `doc.groups`. A group's members must sit next to each other in `doc.layers`. Any reordering must go through `engine/groups.ts` (`placeLayers`, `restack`, `normalizeGroups`).
8. **Masks:** `layer.maskId` points at another layer that is *not drawn itself*. Deleting or duplicating layers must keep mask references valid (`remapMasks`, `removeLayers`).
9. **Engine code is pure and DOM-light** (`src/engine/*`): unit-testable in jsdom and usable from the export worker. UI lives in `src/components`. Browser-API glue (files, export, SVG parsing) lives in `src/lib`.
10. **Tests are the contract.** E2E specs use `data-testid` attributes, so keep existing ids when you refactor UI. They fail on *any* console error, and in dev mode on React warnings too.
11. **AI must cost nothing while off.** Never import `@huggingface/transformers` outside `workers/ai.worker.ts`, and never import `src/ai/pipeline.ts` (or zod) statically from UI code: `aiStore` loads it with `import()`. The AI applies changes through the pure `executePlan` and then `commitDoc`, which is one undo step. The JSON contract lives in `src/ai/schema.ts`. If you change it, update the few-shot examples in `prompt.ts`; the `ai-training/` generator picks the change up automatically.

12. **Icons are files, not code.** `scripts/build-icons.mjs` writes `public/icons/` (gitignored, rebuilt before `dev` / `build`); `lib/icons.ts` fetches name lists and chunks at runtime. Never import `@iconify-json/*` from `src/`.

## Where things live

```
src/types/document.ts        The persisted data model
src/engine/                  Pure logic: renderer, animation presets, keyframes, shapes, SVG path maths,
                             groups, gradients, transforms/resizing, hit-testing, snapping, factory/defaults
src/lib/                     Browser glue: GIF/video export, MP4/MOV muxer, SVG import, project load/save, files
scripts/build-icons.mjs      Icon library files (public/icons/) from the @iconify-json/* dev dependencies
index.html                   SEO: title, meta / Open Graph tags, JSON-LD and crawlable text inside #root (React replaces it)
src/workers/gif.worker.ts    Off-thread GIF encoding
src/workers/ai.worker.ts     On-device LLM (Transformers.js), only alive while "Enable AI" is on
src/ai/                      AI assistant: schema, prompt, context, JSON repair, executor, fallback, aiStore
src/ai/vocabulary.ts         Every synonym / phrase the AI understands (effects, shapes, outline, typos): edit this to teach new wording
ai-training/                 Optional LoRA fine-tuning kit (not part of the build)
src/store/editorStore.ts     The single Zustand store (document, selection, history, playback, UI state)
src/store/actions.ts         Async/IO actions (add images / SVGs, open / save project)
src/hooks/                   Keyboard shortcuts, playback clock
src/components/              React UI (Stage = canvas + overlays, panels, Timeline, dialogs)
e2e/                         Playwright specs + helpers
```

## Conventions

- TypeScript strict, no `any` in new code. Format to match the surrounding code: 2-space indent, single quotes, long lines are fine (~180 columns).
- UI: Tailwind v4 utility classes. Shared controls live in `components/ui.tsx` (`Button`, `NumberField`, `ColorField`, `SelectField`, `Section`, `Modal`, ...). Icons come from `lucide-react`.
- Every interactive element gets a `data-testid`. Every user-visible feature gets a unit test (engine) and/or an E2E test (UI).
- User-facing errors go through `toast(message, 'error')`. Don't use `alert`.
- No new runtime dependencies without a good reason. The MP4/MOV muxer and the SVG parser are hand-written on purpose.
