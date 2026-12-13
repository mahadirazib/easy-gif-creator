import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Film, Loader2 } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { exportGif, ExportCancelled, type ExportProgress } from '../../lib/exportGif';
import { QUALITY_SETTINGS, type GifQuality } from '../../lib/gifBuilder';
import { downloadBlob, formatBytes, safeFilename } from '../../lib/files';
import { frameCount } from '../../engine/renderer';
import { FPS_OPTIONS, MAX_DOC_SIZE } from '../../engine/factory';
import { Button, ColorField, Label, Modal, NumberField, SelectField, cx } from '../ui';
import { exportVideo, findMp4Codec, videoSize, VIDEO_QUALITY_LABELS, type VideoQuality } from '../../lib/exportVideo';

export type ExportFormat = 'gif' | 'mp4' | 'mov';

const FORMATS: { id: ExportFormat; label: string; hint: string }[] = [
  { id: 'gif', label: 'GIF', hint: 'Animated image · plays everywhere · 256 colours, 1-bit transparency' },
  { id: 'mp4', label: 'MP4', hint: 'H.264 video · small files for social media · no transparency' },
  { id: 'mov', label: 'MOV (transparent)', hint: 'QuickTime, PNG codec · lossless with full alpha · for video editors (After Effects, Premiere, Resolve, Final Cut)' },
];

type LoopChoice = 'forever' | 'once' | 'custom';

export function ExportDialog() {
  const doc = useEditor((s) => s.doc);
  const { closeDialog, setFps, toast } = useEditor.getState();
  const [fps, setLocalFps] = useState(doc.fps);
  const [quality, setQuality] = useState<GifQuality>('high');
  const [loop, setLoop] = useState<LoopChoice>(doc.loop ? 'forever' : 'once');
  const [loopTimes, setLoopTimes] = useState(3);
  const [scale, setScale] = useState(1);
  const [filename, setFilename] = useState('animation');
  const [format, setFormat] = useState<ExportFormat>('gif');
  const [videoQuality, setVideoQuality] = useState<VideoQuality>('high');
  const [matte, setMatte] = useState(doc.background.type === 'transparent' ? '#ffffff' : doc.background.color);
  /** null = checking, '' = unsupported, else the codec string. */
  const [mp4Codec, setMp4Codec] = useState<string | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<{ blob: Blob; url: string; name: string; format: ExportFormat } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);

  const busy = progress !== null && progress.phase !== 'done' && !error;
  const frames = frameCount(doc.duration, fps);
  const maxScale = Math.min(2, MAX_DOC_SIZE / Math.max(doc.width, doc.height));
  const scales = [0.25, 0.5, 0.75, 1, 1.5, 2].filter((s) => s <= Math.max(1, maxScale));
  const { width: outW, height: outH } = format === 'gif' ? { width: Math.round(doc.width * scale), height: Math.round(doc.height * scale) } : videoSize(doc, scale, format);
  const transparentDoc = doc.background.type === 'transparent';

  useEffect(() => {
    if (format !== 'mp4') return;
    let alive = true;
    setMp4Codec(null);
    void findMp4Codec(outW, outH, fps).then((c) => alive && setMp4Codec(c ?? ''));
    return () => {
      alive = false;
    };
  }, [format, outW, outH, fps]);
  const mp4Unsupported = format === 'mp4' && mp4Codec === '';

  const start = async () => {
    setError(null);
    setResult(null);
    const controller = new AbortController();
    abortRef.current = controller;
    // Keep the editor's preview fps in sync with what we export.
    if (fps !== doc.fps) setFps(fps);
    const exportDoc = { ...useEditor.getState().doc, fps };
    try {
      const blob =
        format === 'gif'
          ? await exportGif(exportDoc, {
              fps,
              quality,
              scale,
              loopCount: loop === 'forever' ? 0 : loop === 'once' ? 1 : Math.max(1, loopTimes),
              signal: controller.signal,
              onProgress: setProgress,
            })
          : await exportVideo(exportDoc, { format, fps, scale, quality: videoQuality, matte, signal: controller.signal, onProgress: setProgress });
      const name = `${safeFilename(filename)}.${format}`;
      const url = URL.createObjectURL(blob);
      setResult({ blob, url, name, format });
      downloadBlob(blob, name);
      toast(`Exported ${name} (${formatBytes(blob.size)})`, 'success');
    } catch (err) {
      if (err instanceof ExportCancelled) {
        setProgress(null);
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      abortRef.current = null;
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    setProgress(null);
  };

  const pct = Math.round((progress?.ratio ?? 0) * 100);
  const phaseLabel =
    progress?.phase === 'preparing'
      ? 'Preparing images…'
      : progress?.phase === 'rendering'
        ? `Rendering & encoding frame ${Math.max(progress.encoded, 1)} of ${progress.total}…`
        : progress?.phase === 'finalizing'
          ? `Finalizing ${format.toUpperCase()}…`
          : progress?.phase === 'done'
            ? 'Done!'
            : '';

  return (
    <Modal
      title="Export"
      onClose={() => {
        cancel();
        closeDialog();
      }}
      width={520}
      testId="export-dialog"
      dismissable={!busy}
      footer={
        busy ? (
          <Button onClick={cancel} data-testid="export-cancel">
            Cancel
          </Button>
        ) : (
          <>
            <Button onClick={closeDialog}>Close</Button>
            {result ? (
              <Button variant="primary" onClick={() => downloadBlob(result.blob, result.name)} data-testid="export-download-again">
                <Download size={14} /> Download again
              </Button>
            ) : null}
            <Button variant={result ? 'default' : 'primary'} onClick={start} disabled={mp4Unsupported || (format === 'mp4' && mp4Codec === null)} data-testid="export-start">
              {result ? 'Export again' : `Export ${format === 'mov' ? 'MOV' : format.toUpperCase()}`}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <div>
          <Label className="mb-1">Format</Label>
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Export format">
            {FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={format === f.id}
                disabled={busy}
                title={f.hint}
                data-testid={`export-format-${f.id}`}
                onClick={() => {
                  setFormat(f.id);
                  setResult(null);
                  setProgress(null);
                  setError(null);
                }}
                className={cx(
                  'h-9 rounded border text-[12px] font-medium transition-colors disabled:opacity-50',
                  format === f.id ? 'border-accent bg-accent/20 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:bg-panel-3',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-gray-500" data-testid="export-format-hint">
            {FORMATS.find((f) => f.id === format)!.hint}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <SelectField label="Frame rate" value={fps} disabled={busy} testId="export-fps" options={FPS_OPTIONS.map((f) => ({ value: f, label: `${f} fps` }))} onChange={setLocalFps} />
          <SelectField label="Size" value={scale} disabled={busy} testId="export-scale" options={scales.map((s) => ({ value: s, label: `${Math.round(s * 100)}% (${Math.round(doc.width * s)}×${Math.round(doc.height * s)})` }))} onChange={setScale} />
          {format === 'gif' && (
            <>
              <SelectField<GifQuality>
                label="Quality"
                value={quality}
                disabled={busy}
                testId="export-quality"
                options={(Object.keys(QUALITY_SETTINGS) as GifQuality[]).map((q) => ({ value: q, label: QUALITY_SETTINGS[q].label }))}
                onChange={setQuality}
              />
              <SelectField<LoopChoice>
                label="Loop"
                value={loop}
                disabled={busy}
                testId="export-loop"
                options={[
                  { value: 'forever', label: 'Loop forever' },
                  { value: 'once', label: 'Play once' },
                  { value: 'custom', label: 'Play N times' },
                ]}
                onChange={setLoop}
              />
              {loop === 'custom' && <NumberField label="Times" value={loopTimes} min={1} max={100} onChange={setLoopTimes} disabled={busy} testId="export-loop-times" />}
            </>
          )}
          {format === 'mp4' && (
            <>
              <SelectField<VideoQuality>
                label="Quality"
                value={videoQuality}
                disabled={busy}
                testId="export-video-quality"
                options={(Object.keys(VIDEO_QUALITY_LABELS) as VideoQuality[]).map((q) => ({ value: q, label: VIDEO_QUALITY_LABELS[q] }))}
                onChange={setVideoQuality}
              />
              {transparentDoc && <ColorField label="Background (no transparency in MP4)" value={matte} onChange={setMatte} disabled={busy} testId="export-matte" />}
            </>
          )}
        </div>
        {format === 'mp4' && mp4Unsupported && (
          <div className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200" data-testid="export-mp4-unsupported">
            This browser can't encode MP4 (H.264) video. Use Chrome, Edge or Safari, or export a GIF or MOV instead.
          </div>
        )}
        {format === 'mov' && (
          <p className="text-[11px] leading-relaxed text-gray-500">
            Lossless, so files are large. Browsers can't play this format, so open it in a video editor or QuickTime. Transparent areas stay transparent{transparentDoc ? '' : ', so set the background to Transparent if you need a cut-out'}.
          </p>
        )}
        <div>
          <Label className="mb-0.5">File name</Label>
          <div className="flex items-center gap-1">
            <input className="field" value={filename} disabled={busy} onChange={(e) => setFilename(e.target.value)} data-testid="export-filename" />
            <span className="text-[12px] text-gray-400" data-testid="export-ext">
              .{format}
            </span>
          </div>
        </div>
        <div className="rounded border border-edge bg-panel-2 px-3 py-2 text-[12px] text-gray-300" data-testid="export-summary">
          {outW}×{outH}px · {frames} frames · {doc.duration.toFixed(2)}s @ {fps} fps
          {transparentDoc && (format === 'mp4' ? ` · transparent areas → ${matte}` : ' · transparent background')}
        </div>

        {progress && !error && (
          <div className="space-y-1.5" data-testid="export-progress">
            <div className="flex items-center justify-between text-[12px]">
              <span className="flex items-center gap-1.5 text-gray-300">
                {progress.phase === 'done' ? <CheckCircle2 size={14} className="text-emerald-400" /> : <Loader2 size={14} className="animate-spin" />}
                {phaseLabel}
              </span>
              <span className="text-gray-400 tabular-nums">{pct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-panel-3">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-150"
                style={{ width: `${pct}%` }}
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                data-testid="export-progress-bar"
              />
            </div>
          </div>
        )}
        {error && (
          <div className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-300" data-testid="export-error">
            Export failed: {error}
          </div>
        )}
        {result && (
          <div className="flex items-center gap-3 rounded border border-emerald-500/30 bg-emerald-500/5 p-2" data-testid="export-result">
            {result.format === 'gif' && <img src={result.url} alt="Exported GIF preview" className="checkerboard h-20 w-20 rounded object-contain" />}
            {result.format === 'mp4' && <video src={result.url} className="h-20 w-20 rounded bg-black object-contain" autoPlay loop muted playsInline data-testid="export-video-preview" />}
            {result.format === 'mov' && (
              <div className="checkerboard flex h-20 w-20 items-center justify-center rounded text-gray-700">
                <Film size={28} />
              </div>
            )}
            <div className="text-[12px] text-gray-300">
              <div className="font-medium text-white">{result.name}</div>
              <div data-testid="export-size">{formatBytes(result.blob.size)}</div>
              <div className="text-gray-500">Downloaded to your device</div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
