import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2 } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { exportGif, ExportCancelled, type ExportProgress } from '../../lib/exportGif';
import { QUALITY_SETTINGS, type GifQuality } from '../../lib/gifBuilder';
import { downloadBlob, formatBytes, safeFilename } from '../../lib/files';
import { frameCount } from '../../engine/renderer';
import { FPS_OPTIONS, MAX_DOC_SIZE } from '../../engine/factory';
import { Button, Label, Modal, NumberField, SelectField } from '../ui';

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
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<{ blob: Blob; url: string; name: string } | null>(null);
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
  const outW = Math.round(doc.width * scale);
  const outH = Math.round(doc.height * scale);

  const start = async () => {
    setError(null);
    setResult(null);
    const controller = new AbortController();
    abortRef.current = controller;
    // Keep the editor's preview fps in sync with what we export.
    if (fps !== doc.fps) setFps(fps);
    const exportDoc = { ...useEditor.getState().doc, fps };
    try {
      const blob = await exportGif(exportDoc, {
        fps,
        quality,
        scale,
        loopCount: loop === 'forever' ? 0 : loop === 'once' ? 1 : Math.max(1, loopTimes),
        signal: controller.signal,
        onProgress: setProgress,
      });
      const name = `${safeFilename(filename)}.gif`;
      const url = URL.createObjectURL(blob);
      setResult({ blob, url, name });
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
          ? 'Finalizing GIF…'
          : progress?.phase === 'done'
            ? 'Done!'
            : '';

  return (
    <Modal
      title="Export animated GIF"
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
            <Button variant={result ? 'default' : 'primary'} onClick={start} data-testid="export-start">
              {result ? 'Export again' : 'Export GIF'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <SelectField label="Frame rate" value={fps} disabled={busy} testId="export-fps" options={FPS_OPTIONS.map((f) => ({ value: f, label: `${f} fps` }))} onChange={setLocalFps} />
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
          {loop === 'custom' ? (
            <NumberField label="Times" value={loopTimes} min={1} max={100} onChange={setLoopTimes} disabled={busy} testId="export-loop-times" />
          ) : (
            <SelectField label="Size" value={scale} disabled={busy} testId="export-scale" options={scales.map((s) => ({ value: s, label: `${Math.round(s * 100)}% (${Math.round(doc.width * s)}×${Math.round(doc.height * s)})` }))} onChange={setScale} />
          )}
        </div>
        {loop === 'custom' && (
          <SelectField label="Size" value={scale} disabled={busy} testId="export-scale" options={scales.map((s) => ({ value: s, label: `${Math.round(s * 100)}% (${Math.round(doc.width * s)}×${Math.round(doc.height * s)})` }))} onChange={setScale} />
        )}
        <div>
          <Label className="mb-0.5">File name</Label>
          <div className="flex items-center gap-1">
            <input className="field" value={filename} disabled={busy} onChange={(e) => setFilename(e.target.value)} data-testid="export-filename" />
            <span className="text-[12px] text-gray-400">.gif</span>
          </div>
        </div>
        <div className="rounded border border-edge bg-panel-2 px-3 py-2 text-[12px] text-gray-300" data-testid="export-summary">
          {outW}×{outH}px · {frames} frames · {doc.duration.toFixed(2)}s @ {fps} fps
          {doc.background.type === 'transparent' && ' · transparent background'}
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
            <img src={result.url} alt="Exported GIF preview" className="checkerboard h-20 w-20 rounded object-contain" />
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
