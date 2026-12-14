# Easy Motion Creator

A Photopea / Canva-style **motion graphics** editor (formerly *Easy GIF Creator*) that runs **100% in the browser**. It exports **GIF, MP4 and transparent MOV**. Canvas editing, animation playback, project save/load and all encoding happen client-side. There is no backend, and your images never leave your machine.

## Features

- **Documents**: a startup / *New* dialog with custom width × height and presets (500×500 Square, 800×600 Banner, 1080×1080 Social, 300×250 Ad, 728×90 Leaderboard, Story, HD, Emoji), plus a solid, transparent or image background (cover / contain / stretch).
- **Drag & drop**: drop PNG / JPG / SVG / WebP / GIF files on the canvas, either **as layers** or **as the background**. Dropping a project `.json` opens it.
- **Tools**: Select/Move/Transform, Text (click to place, type in place, double-click to edit), **Pen** (draw freehand lines), Shapes (rectangle, rounded rectangle, circle/ellipse, triangle, star, polygon, heart, arrow, line), **Icon library**, Image upload and Background settings. Shapes can be clicked to add or dragged out.
- **Icon library** (K): search ~76,000 free icons from 14 sets (Lucide, Tabler, Phosphor, Material, Fluent, Heroicons, Bootstrap, Remix, Carbon, Font Awesome, Simple Icons…), pick a colour, and add them as editable shapes. The icons are served as static files from `public/icons/` and only load when the modal is open.
- **Pen** (P): draw freehand strokes with adjustable colour, width and smoothing. Each stroke becomes an editable outline shape.
- **Edit points** (A, Enter or double-click a drawing): Illustrator-style editing of pen drawings, imported SVG paths and icons. Drag anchor points and Bézier handles, add (+) and remove (−) points, switch corner ↔ smooth (Shift+C), and Delete points to open a path.
- **Line drawing**: animate a shape's outline being drawn: Draw on, Draw off, Draw on & off and Trace, staggered across an icon's parts. Draw start / Draw end are keyframable too.
- **Canvas**: move, resize (8 handles, Shift keeps the aspect ratio) and rotate (Shift snaps to 15°). It has multi-selection (Shift-click or marquee), **snap-to-centre and edge guides** (Alt turns them off) and path-accurate hit-testing, so you can click *through* the hole of an unfilled ring.
- **Alignment bar**: left / centre / right / top / middle / bottom. With one layer selected, it aligns to the canvas. With several selected, it aligns to the **largest** one, so text centres inside a circle without moving the circle.
- **Context menu** (canvas & layers panel): Bring to Front, Bring Forward, Send Backward, Send to Back, Group / Ungroup, Duplicate, Lock, Hide, Delete.
- **Layers panel**: z-ordered list with drag-to-reorder, up/down buttons, visibility, lock, rename (double-click), duplicate and delete.
- **SVG import as editable shapes**: uploading or dropping an `.svg` turns every path, rect, circle, ellipse, line, polyline and polygon into a *Custom path* shape layer. Fills, strokes, opacity, linear / radial gradients, even-odd holes, transforms, `<use>`, `<style>` classes and `<text>` all carry over, and the pieces arrive grouped under the file's name. Embedded bitmaps, filters and clip paths are skipped (the toast says so). An SVG with nothing convertible, or with more than 400 shapes, is added as a plain image instead.
- **Groups**: Ctrl+G groups the selection and Ctrl+Shift+G ungroups (also in the Layers panel header, the context menu and the Properties panel). A click on the canvas selects the whole group, so it moves, scales, hides and locks as one. Double-click picks a single member. In the Layers panel, groups fold, rename and reorder as a block, and you can drag a layer into or out of a group. Duplicating or copy-pasting a whole group makes a new group. Groups are one level deep.
- **Panel toggles**: an icon bar above the Layers panel shows or hides each sidebar section: Layers, Properties, Mask, Timing & fades, Animation effect. Layers and Properties are on by default. The choice is remembered in the browser. The selected keyframe's editor always appears when you pick a keyframe.
- **Properties**: X / Y / W / H, rotation and opacity.
  - Shapes: fill with a **No fill (transparent)** toggle, stroke colour and width, corner radius, points and sides.
  - Text: content, font, size, weight, italic, colour, alignment, line height, letter spacing, outline and shadow.
- **Animation presets**: None, Pulse, Bounce, Spin (CW/CCW), Blink, Slide In (←→↑↓), Zoom In, Zoom Out, Scale Up + Fade, Scale Down + Fade, Shake, Wiggle and Float.
  - Controls for speed, intensity, easing, loop mode (loop / once / ping-pong) and delay.
  - Looping presets automatically fit a whole number of cycles into the layer's lifetime, so the GIF loops seamlessly. A **Fit** button fixes it after edits.
- **Resizing**:
  - **Alt** grows or shrinks from the centre (both ways) instead of from the opposite side.
  - **Shift** keeps the aspect ratio; **Shift+Alt** does both. Images and text keep their ratio on corner handles anyway.
  - Pressing or releasing a modifier mid-drag applies immediately. Alt also draws new shapes out from their centre.
  - **Multi-selection** shows one dashed bounding box with 8 handles that scales every selected layer together: sizes, spacing and text font sizes.
    - Rotated layers keep their rotation.
    - Selections with text or images keep proportions on corners.
    - The same Alt / Shift rules apply, and one drag is one undo step.
- **Gradient fills** for shapes and text: Solid, Linear or Radial, with 2–8 colour stops. Drag the stop markers, click the bar to add a stop, double-click a marker to remove it, and Reverse the gradient. The linear angle can be keyframed (e.g. 0° → 360° for a rotating gradient). On text, one gradient spans the whole text box; the outline stays a solid colour.
- **Masks (track mattes)**: any layer can use another layer as its mask, either *Show inside* (crop a photo to a circle) or *Cut out* (punch text out of a shape).
  - The mask layer isn't drawn itself; its shape, opacity, fades, keyframes and preset all apply, so animated reveals work.
  - It's ghosted on the canvas while selected, can't be clicked on the canvas otherwise (pick it in the Layers panel), and shows a MASK badge there.
  - Deleting a mask unmasks its layers. Duplicating or pasting a layer together with its mask keeps the copies linked.
- **Fade in / out** per layer (seconds from the layer's start and end), independent of presets, so they stack: for example Blink with a fade in and a fade out. Set them in *Timing & fades* or in the layer's expanded timeline row. The bars show the fades as gradients.
- **Keyframes** for X, Y, Scale, Rotation, Opacity, and for colours and stroke widths (shape fill and stroke, text colour and outline). Colours interpolate smoothly. Each keyframe has its own easing, including *Hold* for a step change.
  - Add keyframes with the ◇ diamond next to a property, or expand a layer in the timeline (▸) and pick **+ Add keyframe…**.
  - Once a property is animated, any change to it (fields, or dragging on the canvas) writes a keyframe at the playhead, After Effects style.
  - In the timeline, click a diamond to select it and jump to it; drag it to retime; double-click a track to add one; press Delete to remove it. ✕ stops animating that property and keeps its current value.
  - Keyframe times are relative to the layer, so they move with its bar. Trimming the bar's start leaves them in place.
  - Keyframes stack with presets: positions and rotation add, while scale and opacity multiply.
- **Timeline**: duration (0.5–15s) and FPS (5–30) settings, plus Play/Pause, Stop (back to frame 0), a Loop toggle and a scrubbable ruler. Per-layer bars can be dragged, and their edges trimmed, to set start and end times (snapped to frames).
- **Save / Open project (`.json`)**: a self-contained file with images embedded as data URLs. Opening validates the file and fills in defaults for missing fields.
- **Export** (header button or Ctrl+E) as **GIF**, **MP4** or **MOV (transparent)**. Every format shares the frame rate, size and file name settings, plus a progress bar and a cancel button.
  - GIF: quality and loop (forever / once / N times). It's encoded in a Web Worker, and transparent backgrounds become real GIF transparency.
  - MP4: H.264 through the browser's WebCodecs encoder, with a quality setting. Transparent areas are filled with a background colour you choose.
  - MOV: QuickTime with the PNG codec. It's lossless and keeps full alpha, for After Effects, Premiere, Resolve and Final Cut.
  - The MP4 and MOV files are written by a small built-in muxer, so there are no extra dependencies.
- **Undo / redo** and keyboard shortcuts (press `?` in the app to see them). These include copy/cut/paste of layers, frame stepping (`,` `.` `←` `→`, with Shift for 10 frames, plus Home and End), and Space for play/pause even when a button or dropdown has focus. Esc leaves a text field.

- **Motion paths**: when both X and Y are keyframed, the selected layer's path is drawn on the canvas with draggable keyframe dots. In Properties → *Motion path* you can switch between **Raw path** (straight lines, corners at each keyframe) and **Smooth curve**, set the **Smoothness** in between, and **Simplify** the path to remove keyframes that barely change it.
- **AI assistant (optional, on-device)**: switch on *Enable AI* in the header and describe what you want, for example "add a yellow star in the center and make it spin and pulse" or "spin the wheels of my car and move it from left to right".
  - A small language model runs in a Web Worker in your browser. Nothing is sent to a server. The default is **Easy Motion AI**: SmolLM2-360M fine-tuned on this editor's actions (about 270–365 MB, served with the app from `public/models/easy-motion-lora/` and cached by the browser). The base SmolLM2 and Qwen2.5 models are in the list too.
  - Its answer is strict JSON. The app repairs and validates it, then applies it to the canvas as one undo step.
  - Imported SVG parts can be targeted by shape and position: round parts at the bottom of a group are tagged as wheels.
  - It can add icons from the icon library ("add a rocket icon that draws itself"), and uses preset effects first, keyframes and motion paths only when no preset fits, and says so when something isn't possible.
  - While AI is off, nothing is downloaded or kept in memory. Turning it off terminates the worker.
  - The optional LoRA fine-tuning kit is in [`ai-training/`](ai-training/README.md).

## Documentation for developers and AI agents

Start with [AGENTS.md](AGENTS.md); `CLAUDE.md` imports it. Details are in `docs/`: [ARCHITECTURE](docs/ARCHITECTURE.md), [DOCUMENT_MODEL](docs/DOCUMENT_MODEL.md), [FEATURES](docs/FEATURES.md), [EXPORT](docs/EXPORT.md) and [DEVELOPMENT](docs/DEVELOPMENT.md), which includes recipes for adding shapes, presets, fields and export formats.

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
    keyframes.ts         Keyframe tracks: resolveLayer(layer, t), colour interpolation, fadeFactor
    transform.ts         Handle resizing (keep ratio / from centre) and group scaling
    gradient.ts          Gradient geometry (CSS-compatible angles), stop helpers, CSS previews
    pathData.ts          SVG path parsing (arcs/quads → cubics), transforms, exact bounds, cached tracing
    groups.ts            Layer groups: contiguity, group/ungroup, block-aware restacking, drop placement
    renderer.ts          renderFrame(ctx, doc, t) — shared by preview and export
    shapes.ts text.ts    Shape paths and text layout/measurement
    geometry.ts snapping.ts hitTest.ts   Transforms, snap guides, path-accurate picking
    factory.ts           Layer/document constructors and defaults
  lib/
    gifBuilder.ts        Quantise + encode frames (gifenc), exact centisecond timing
    exportGif.ts         Render every frame → Web Worker encoder, progress, cancel
    gifInspect.ts        Tiny GIF89a parser used to verify exports
    project.ts           .json save/load with validation and normalisation
    exportVideo.ts       MP4 (WebCodecs H.264) and transparent MOV (PNG codec) export
    isoMuxer.ts          Dependency-free MP4 / QuickTime writer + reader used by tests
    svgImport.ts         SVG file → shape / text layers (styles, gradients, transforms, fitting)
  workers/gif.worker.ts  Off-main-thread encoder
  store/editorStore.ts   Document, selection, history, playback and UI state
  components/            Header, Toolbar, Stage (canvas), panels, Timeline, dialogs
```

**Preview = export.** Playback snaps time to whole frames (`floor(t·fps)/fps`), and the exporter renders exactly those frame times with the same renderer. GIF delays are in centiseconds, so they're distributed (e.g. 3/3/4 cs at 30 fps) so the total duration stays exact.

## Scripts

```bash
git lfs install      # once per machine: the fine-tuned AI model (≈1 GB) is stored with Git LFS
npm install
npm run dev          # start the dev server (writes the icon library to public/icons/ on first run, ~1 min)
npm run build        # type-check + production build (dist/)
npm run icons        # rebuild the icon library after updating the @iconify-json/* packages
npm run preview      # serve the production build
npm test             # unit tests (Vitest)
npm run test:e2e     # end-to-end tests (Playwright; builds and serves the app)
E2E_DEV=1 npm run test:e2e   # E2E against the dev server, React warnings fail the run
```

The first E2E run needs a browser: `npx playwright install chromium`.

**SEO before publishing:** set your domain when building so the canonical URL, social-card links, structured data and `sitemap.xml` are filled in: `SITE_URL=https://your-domain.com npm run build` (or put `SITE_URL=https://your-domain.com` in a `.env` file). Without it, `robots.txt` is still written but the absolute-URL tags and the sitemap are left out. The share image is `public/og-image.png` (1200×630).

Hosting on Apache (e.g. Laragon): copy `dist/` to the web root. Its `.htaccess` compresses and caches the icon files and sends the cross-origin isolation headers the AI uses for multi-threading. Other hosts need the same two headers: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`.

## Tests

- **Unit**: the AI pipeline (JSON extraction and repair, synonym normalisation, per-action validation, prompt building, geometry tags such as wheel detection, target resolution, the executor for each action, the keyword fallback), motion paths (raw vs spline, blending, hold, simplification), the MP4 / MOV muxer (box layout, sample tables, key frames, durations, alpha depth) and even sizing for MP4, SVG path parsing (relative / implicit / packed-flag syntax, arcs, quadratics, error recovery), exact curve bounds and transforms, SVG import (fitting, styles and classes, inheritance, opacity, gradients, `<use>`, text, skipped content, limits), colour parsing, group operations (contiguity, restacking rules, drop placement, copy remapping), group / path project round-trip, resize maths (Alt from the centre, Shift ratio, rotated and scaled layers, group scaling), gradient geometry and stop helpers, mask bookkeeping (delete / duplicate), gradient and mask project round-trip and repair, keyframe evaluation (numbers, colours, hold, easing), auto-keying in the store, track removal, v1→v2 project migration, animation maths for every preset, easing, geometry and resize anchoring, snapping, frame timing, GIF encoding (verified with the built-in GIF parser), project round-trip and validation, and store actions (z-order, alignment, undo/redo, duplicate, duration changes).
- **E2E** (real app in headless Chromium, failing on any console error), covering:
  - The full key scenario: a 500×500 doc with a dropped product background, a filled circle and an outlined ring, and "75% OFF" text centred with the alignment tools. It goes on to Right-click → Bring to Front, Pulse and Blink effects, a trimmed timeline bar and Play/Pause/Stop. Then it saves to `.json`, **reloads**, opens the file and checks that the document and canvas pixels are identical. Finally it exports a GIF and parses the bytes to check it's GIF89a at 500×500 with 45 frames, a 3.00s total duration, infinite looping and distinct frames, and that the browser can decode it.
  - Drag & drop, upload, background dialog, move with snap guides, resize, rotate, undo/redo, nudge, shape drawing, marquee selection, layer panel operations, in-place text editing, timeline windows, transparent and scaled export, export cancellation, invalid project files and layout overlap checks.
  - Keyframes: colour and scale animation built from the timeline dropdown and the ◇ toggles, keyframe drag, Hold easing, Delete, and double-click to add. The saved JSON and the exported GIF frames are checked too. Blink stacked with fade in/out is checked through canvas pixels.
  - Scaling: Alt and Shift+Alt resize, Alt pressed mid-drag, and multi-selection scaling from the group box (corner, Alt, Shift+Alt, edge, undo, text + shape mix).
  - Gradients and masks: linear, angle, radial, stop add/remove/drag/undo, Reverse and a keyframed rotating gradient, all checked through canvas pixels, plus save and export. A red→blue text gradient. Masks covering Show inside and Cut out, the mask not being drawn, click-through, the selected-mask ghost, an animated (fading) mask in preview and in the GIF, and delete/undo.
  - Video export: the format picker, then a transparent MOV parsed back and its first PNG frame decoded to check that alpha survives, then an MP4 parsed back (codec, even size, frame count, key frames, exact 3 s) and played in the browser.
  - SVG import, groups and panel toggles: an SVG with a gradient, a transformed circle and an even-odd frame imports as a group and is checked through canvas pixels. A bitmap-only SVG falls back to an image. Grouping covers Ctrl+G, click-selects-group, moving, double-click into the group, hide, fold, rename, drag into a group, ungroup and undo, plus duplicate and copy/paste of a whole group. Section toggles cover the defaults, showing and hiding, and being remembered after a reload.
  - AI and motion paths: AI is off by default and loads nothing. Enabling it starts the worker, and disabling it terminates the worker. Chat actions from a mocked model (including broken JSON and an invalid action) are applied, and one reply is one undo step. The keyword fallback is tested too. Motion paths cover raw vs smooth, the smoothness slider, simplify, and dragging a path point with undo. `AI_REAL=1` also runs the real model end to end.
  - Shortcuts: Space with a focused button, shortcuts after a dropdown, sliders keeping their arrow keys, typing in fields, copy/cut/paste, and the frame, zoom, z-order and dialog keys.
