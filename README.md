# Easy GIF Creator

A Photopea / Canva-style editor for **animated GIFs** that runs **100% in the browser**. Canvas editing, animation playback, project save/load and GIF encoding all happen client-side. There is no backend, and your images never leave your machine.

## Features

- **Documents**: a startup / *New* dialog with custom width × height and presets (500×500 Square, 800×600 Banner, 1080×1080 Social, 300×250 Ad, 728×90 Leaderboard, Story, HD, Emoji), plus a solid, transparent or image background (cover / contain / stretch).
- **Drag & drop**: drop PNG / JPG / SVG / WebP / GIF files on the canvas, either **as layers** or **as the background**. Dropping a project `.json` opens it.
- **Tools**: Select/Move/Transform, Text (click to place, type in place, double-click to edit), Shapes (rectangle, rounded rectangle, circle/ellipse, triangle, star, polygon, heart, arrow, line). Shapes can be clicked to add or dragged out. There's also Image upload and Background settings.
- **Canvas**: move, resize (8 handles, Shift keeps the aspect ratio) and rotate (Shift snaps to 15°). It has multi-selection (Shift-click or marquee), **snap-to-centre and edge guides** (Alt turns them off) and path-accurate hit-testing, so you can click *through* the hole of an unfilled ring.
- **Alignment bar**: left / centre / right / top / middle / bottom. With one layer selected, it aligns to the canvas. With several selected, it aligns to the **largest** one, so text centres inside a circle without moving the circle.
- **Context menu** (canvas & layers panel): Bring to Front, Bring Forward, Send Backward, Send to Back, Duplicate, Lock, Hide, Delete.
- **Layers panel**: z-ordered list with drag-to-reorder, up/down buttons, visibility, lock, rename (double-click), duplicate and delete.
- **Properties**: X / Y / W / H, rotation and opacity.
  - Shapes: fill with a **No fill (transparent)** toggle, stroke colour and width, corner radius, points and sides.
  - Text: content, font, size, weight, italic, colour, alignment, line height, letter spacing, outline and shadow.
- **Animation presets**: None, Pulse, Bounce, Spin (CW/CCW), Fade In, Fade Out, Blink, Slide In (←→↑↓), Zoom In, Zoom Out, Shake, Wiggle and Float.
  - Controls for speed, intensity, easing, loop mode (loop / once / ping-pong) and delay.
  - Looping presets automatically fit a whole number of cycles into the layer's lifetime, so the GIF loops seamlessly. A **Fit** button fixes it after edits.
- **Timeline**: duration (0.5–15s) and FPS (5–30) settings, plus Play/Pause, Stop (back to frame 0), a Loop toggle and a scrubbable ruler. Per-layer bars can be dragged, and their edges trimmed, to set start and end times (snapped to frames).
- **Save / Open project (`.json`)**: a self-contained file with images embedded as data URLs. Opening validates the file and fills in defaults for missing fields.
- **Export GIF**: choose the frame rate, quality, loop (forever / once / N times), output size and file name. It shows a progress bar and has a cancel button. Encoding runs in a **Web Worker**, and transparent backgrounds export as real GIF transparency.
- **Undo / redo** and keyboard shortcuts (press `?` in the app to see them).

## Tech stack

| Concern | Choice | Why |
| --- | --- | --- |
| UI | React 19 + TypeScript + Vite | Fast, typed, standard |
| Styling | Tailwind CSS v4 | Consistent dark "pro tool" UI with no runtime cost |
| State | Zustand | Small, fast, and immutable snapshots make undo/redo trivial |
| Rendering | Custom Canvas 2D renderer | **One pure `renderFrame(doc, t)` is used by both the live preview and the exporter**, so the preview is exactly what gets exported |
| GIF encoding | [`gifenc`](https://github.com/mattdesl/gifenc) | Fast, dependency-free, per-frame palettes, transparency, loop control |
| Tests | Vitest (unit) + Playwright (E2E, Chromium) | |

## Architecture

```
src/
  types/document.ts      Serializable document model (layers, background, timeline)
  engine/
    animation.ts         Deterministic preset engine: computeAnimationState(layer, t)
    renderer.ts          renderFrame(ctx, doc, t) — shared by preview and export
    shapes.ts text.ts    Shape paths and text layout/measurement
    geometry.ts snapping.ts hitTest.ts   Transforms, snap guides, path-accurate picking
    factory.ts           Layer/document constructors and defaults
  lib/
    gifBuilder.ts        Quantise + encode frames (gifenc), exact centisecond timing
    exportGif.ts         Render every frame → Web Worker encoder, progress, cancel
    gifInspect.ts        Tiny GIF89a parser used to verify exports
    project.ts           .json save/load with validation and normalisation
  workers/gif.worker.ts  Off-main-thread encoder
  store/editorStore.ts   Document, selection, history, playback and UI state
  components/            Header, Toolbar, Stage (canvas), panels, Timeline, dialogs
```

**Preview = export.** Playback snaps time to whole frames (`floor(t·fps)/fps`), and the exporter renders exactly those frame times with the same renderer. GIF delays are in centiseconds, so they're distributed (e.g. 3/3/4 cs at 30 fps) so the total duration stays exact.

## Scripts

```bash
npm install
npm run dev          # start the dev server
npm run build        # type-check + production build (dist/)
npm run preview      # serve the production build
npm test             # unit tests (Vitest)
npm run test:e2e     # end-to-end tests (Playwright; builds and serves the app)
E2E_DEV=1 npm run test:e2e   # E2E against the dev server, React warnings fail the run
```

The first E2E run needs a browser: `npx playwright install chromium`.

## Tests

- **Unit**: animation maths for every preset, easing, geometry and resize anchoring, snapping, frame timing, GIF encoding (verified with the built-in GIF parser), project round-trip and validation, and store actions (z-order, alignment, undo/redo, duplicate, duration changes).
- **E2E** (real app in headless Chromium, failing on any console error), covering:
  - The full key scenario: a 500×500 doc with a dropped product background, a filled circle and an outlined ring, and "75% OFF" text centred with the alignment tools. It goes on to Right-click → Bring to Front, Pulse and Blink effects, a trimmed timeline bar and Play/Pause/Stop. Then it saves to `.json`, **reloads**, opens the file and checks that the document and canvas pixels are identical. Finally it exports a GIF and parses the bytes to check it's GIF89a at 500×500 with 45 frames, a 3.00s total duration, infinite looping and distinct frames, and that the browser can decode it.
  - Drag & drop, upload, background dialog, move with snap guides, resize, rotate, undo/redo, nudge, shape drawing, marquee selection, layer panel operations, in-place text editing, timeline windows, transparent and scaled export, export cancellation, invalid project files and layout overlap checks.
