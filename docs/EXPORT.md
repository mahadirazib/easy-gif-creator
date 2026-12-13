# Export: GIF, MP4 and transparent MOV

UI: `components/dialogs/ExportDialog.tsx` (opened by the header **Export** button or Ctrl+E). You pick a format, frame rate and size, plus options that depend on the format. Every format renders frames with the same `renderFrame` as the preview, at `frameTimes(duration, fps)`.

| Format | Code | Encoder | Transparency | Notes |
| --- | --- | --- | --- | --- |
| GIF | `lib/exportGif.ts`, `lib/gifBuilder.ts`, `workers/gif.worker.ts` | gifenc (palette quantisation) in a Web Worker | 1-bit (fully transparent or opaque) | Quality = palette size / format. Loop forever / once / N times. Frame delays are spread across centiseconds so the total duration is exact |
| MP4 | `lib/exportVideo.ts` + `lib/isoMuxer.ts` | Browser WebCodecs `VideoEncoder`, H.264 | none: transparent pixels are composited onto a **matte colour** (`destination-over`) | Dimensions rounded up to even numbers. Key frame every 2 s. Bitrate = pixels × fps × bits-per-pixel (low / medium / high) |
| MOV | `lib/exportVideo.ts` + `lib/isoMuxer.ts` | `canvas.toBlob('image/png')` per frame | **full alpha** (PNG codec, 32-bit depth) | Lossless, so files are large. Opens in After Effects, Premiere, Resolve, Final Cut, QuickTime and ffmpeg. Browsers can't play it, so the dialog shows an icon instead of a preview |

## MP4 codec selection
`findMp4Codec(width, height, fps)` tries `avc1.<profile><level>` with `VideoEncoder.isConfigSupported`:
- Profiles are tried in order: High `6400`, Main `4d00`, Constrained Baseline `42e0`, Baseline `4200`.
- The level is chosen from the frame size in macroblocks (3.1 / 4.0 / 5.0 / 5.1 / 6.0).

If nothing is supported (e.g. a browser without WebCodecs H.264), the dialog shows a warning and disables the button.

Encoding back-pressure: the loop waits while `encoder.encodeQueueSize > 4`. The `avcC` decoder configuration comes from the first output chunk's `metadata.decoderConfig.description` (`avc: { format: 'avc' }`).

## The muxer: `lib/isoMuxer.ts`
A dependency-free ISO-BMFF / QuickTime writer for one video track:

```
ftyp   mp4: isom/iso2/avc1/mp41      mov: 'qt  '
mdat   all samples back to back (one chunk)
moov
  mvhd (timescale 1000)
  trak
    tkhd (enabled, width/height 16.16)
    mdia
      mdhd (timescale = fps·1000, so every frame lasts exactly 1000 ticks)
      hdlr 'vide' (mov: component type 'mhlr')
      minf
        vmhd · dinf/dref/url
        stbl
          stsd → 'avc1' + avcC   |  'png ' (depth 32, vendor 'appl')
          stts (run-length durations) · stss (key frames, MP4 only)
          stsc (1 chunk) · stsz (sample sizes) · stco (chunk offset)
```

`inspectVideo(bytes)` reads these files back (brand, codec, size, timescale, duration, sample count, key frames, raw samples). Unit tests and E2E tests use it to verify exports. For example, the E2E test decodes the first PNG sample of a MOV and checks that the corner pixels have alpha 0.

Limits: 32-bit offsets, so files must be under 4 GB (checked). One video track, no audio.

## Adding another format
1. Write `exportX(doc, opts)` in `lib/`. Reuse `renderFrame`, `frameTimes` and `preloadImages`, and report progress through `ExportProgress`. Honour `AbortSignal` by throwing `ExportCancelled`.
2. Add it to `FORMATS` in `ExportDialog.tsx` and branch in `start()`. The extension comes from the format id.
3. Add an E2E test in `e2e/video-export.spec.ts` that downloads the file and validates its bytes.
