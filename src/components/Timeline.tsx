import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Pause, Play, Repeat, Square } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { frameCount } from '../engine/renderer';
import { PRESETS } from '../engine/animation';
import { FPS_OPTIONS, MAX_DURATION, MIN_DURATION } from '../engine/factory';
import type { Layer } from '../types/document';
import { Button, NumberField, SelectField, cx } from './ui';

const LABEL_W = 168;
const ROW_H = 28;

const BAR_COLORS: Record<Layer['type'], string> = {
  text: 'bg-sky-500/70 border-sky-300/70',
  shape: 'bg-rose-500/70 border-rose-300/70',
  image: 'bg-emerald-500/70 border-emerald-300/70',
};

type BarDrag = { id: string; mode: 'move' | 'start' | 'end'; startX: number; origStart: number; origEnd: number; pushed: boolean };

export function Timeline() {
  const doc = useEditor((s) => s.doc);
  const currentTime = useEditor((s) => s.currentTime);
  const isPlaying = useEditor((s) => s.isPlaying);
  const selectedIds = useEditor((s) => s.selectedIds);
  const { togglePlay, stop, setLoop, setDuration, setFps, setTime, select, toggleSelect, updateLayer, pushHistory } = useEditor.getState();

  const trackRef = useRef<HTMLDivElement>(null);
  const [trackW, setTrackW] = useState(600);
  const barDrag = useRef<BarDrag | null>(null);
  const scrubbing = useRef(false);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTrackW(Math.max(100, el.clientWidth - 28)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pxPerSec = trackW / doc.duration;
  const frames = frameCount(doc.duration, doc.fps);
  const frameIdx = Math.min(frames - 1, Math.round(currentTime * doc.fps));
  const frameDur = 1 / doc.fps;
  const snap = (t: number) => Math.round(t * doc.fps) / doc.fps;

  const timeAt = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    return Math.min(doc.duration, Math.max(0, (clientX - r.left - 8) / pxPerSec));
  };

  // ---- scrubbing on the ruler ----
  const onRulerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubbing.current = true;
    useEditor.getState().pause();
    setTime(timeAt(e.clientX));
  };
  const onRulerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubbing.current) setTime(timeAt(e.clientX));
  };
  const onRulerUp = () => {
    scrubbing.current = false;
  };

  // ---- bar dragging ----
  const onBarDown = (e: ReactPointerEvent<HTMLDivElement>, layer: Layer, mode: BarDrag['mode']) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.shiftKey || e.ctrlKey || e.metaKey) toggleSelect(layer.id);
    else if (!selectedIds.includes(layer.id) || selectedIds.length > 1) select([layer.id]);
    barDrag.current = { id: layer.id, mode, startX: e.clientX, origStart: layer.startTime, origEnd: layer.endTime, pushed: false };
  };
  const onBarMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = barDrag.current;
    if (!d) return;
    const dt = (e.clientX - d.startX) / pxPerSec;
    if (!d.pushed) {
      if (Math.abs(e.clientX - d.startX) < 2) return;
      d.pushed = true;
      pushHistory();
    }
    let start = d.origStart;
    let end = d.origEnd;
    if (d.mode === 'move') {
      const len = d.origEnd - d.origStart;
      start = snap(Math.min(doc.duration - len, Math.max(0, d.origStart + dt)));
      end = Math.min(doc.duration, start + len);
    } else if (d.mode === 'start') {
      start = snap(Math.min(d.origEnd - frameDur, Math.max(0, d.origStart + dt)));
    } else {
      end = snap(Math.max(d.origStart + frameDur, Math.min(doc.duration, d.origEnd + dt)));
    }
    updateLayer(d.id, { startTime: start, endTime: end }, false);
  };
  const onBarUp = () => {
    barDrag.current = null;
  };

  // Ruler ticks: choose a step that leaves ≥ 50px between labels.
  const steps = [0.1, 0.25, 0.5, 1, 2, 5];
  const step = steps.find((s) => s * pxPerSec >= 50) ?? 5;
  const ticks: number[] = [];
  for (let t = 0; t <= doc.duration + 1e-6; t += step) ticks.push(Math.round(t * 1000) / 1000);

  const rows = doc.layers.slice().reverse();
  const playheadX = 8 + currentTime * pxPerSec;

  return (
    <section className="flex h-56 shrink-0 flex-col border-t border-edge bg-panel" data-testid="timeline">
      {/* Controls */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-edge px-3">
        <Button variant={isPlaying ? 'default' : 'primary'} size="sm" onClick={togglePlay} data-testid="btn-play" aria-label={isPlaying ? 'Pause' : 'Play'} title="Play / Pause (Space)">
          {isPlaying ? <Pause size={14} /> : <Play size={14} />}
          {isPlaying ? 'Pause' : 'Play'}
        </Button>
        <Button size="sm" onClick={stop} data-testid="btn-stop" aria-label="Stop" title="Stop and reset to frame 0">
          <Square size={12} /> Stop
        </Button>
        <Button size="sm" active={doc.loop} onClick={() => setLoop(!doc.loop)} data-testid="btn-loop" aria-pressed={doc.loop} title="Loop preview">
          <Repeat size={13} /> Loop
        </Button>
        <div className="ml-2 font-mono text-[12px] text-gray-300 tabular-nums" data-testid="time-display">
          {currentTime.toFixed(2)}s / {doc.duration.toFixed(2)}s
        </div>
        <div className="font-mono text-[11px] text-gray-500 tabular-nums" data-testid="frame-display">
          frame {frameIdx + 1}/{frames}
        </div>
        <div className="flex-1" />
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-gray-400">Duration</span>
          <div className="w-24">
            <NumberField value={doc.duration} min={MIN_DURATION} max={MAX_DURATION} step={0.5} precision={2} suffix="s" onChange={setDuration} testId="timeline-duration" />
          </div>
          <span className="text-[11px] text-gray-400">FPS</span>
          <div className="w-24">
            <SelectField value={doc.fps} options={FPS_OPTIONS.map((f) => ({ value: f, label: `${f} fps` }))} onChange={setFps} testId="timeline-fps" />
          </div>
        </div>
      </div>

      {/* Ruler + tracks */}
      <div className="flex min-h-0 flex-1">
        <div className="scroll-thin flex min-h-0 w-full flex-1 overflow-y-auto">
          <div className="sticky left-0 z-10 shrink-0 border-r border-edge bg-panel" style={{ width: LABEL_W }}>
            <div className="sticky top-0 z-10 h-6 border-b border-edge bg-panel" />
            {rows.map((l) => (
              <div
                key={l.id}
                onClick={(e) => (e.shiftKey ? toggleSelect(l.id) : select([l.id]))}
                className={cx(
                  'flex cursor-pointer items-center gap-2 truncate border-b border-edge/50 px-3 text-[12px]',
                  selectedIds.includes(l.id) ? 'bg-accent/20 text-white' : 'text-gray-400 hover:bg-panel-3',
                  !l.visible && 'opacity-50',
                )}
                style={{ height: ROW_H }}
              >
                <span className="truncate">{l.name}</span>
              </div>
            ))}
          </div>
          <div ref={trackRef} className="relative min-w-0 flex-1" data-testid="timeline-tracks">
            <div
              className="sticky top-0 z-10 h-6 cursor-ew-resize border-b border-edge bg-panel-2"
              data-testid="timeline-ruler"
              onPointerDown={onRulerDown}
              onPointerMove={onRulerMove}
              onPointerUp={onRulerUp}
              onPointerCancel={onRulerUp}
            >
              {ticks.map((t) => (
                <div key={t} className="absolute top-0 h-full" style={{ left: 8 + t * pxPerSec }}>
                  <div className="h-2 w-px bg-gray-500" />
                  <span className="absolute top-2 -translate-x-1/2 text-[10px] text-gray-400 tabular-nums">{Number.isInteger(t) ? `${t}s` : t.toFixed(step < 0.5 ? 2 : 1)}</span>
                </div>
              ))}
            </div>
            {rows.map((l) => {
              const left = 8 + l.startTime * pxPerSec;
              const width = Math.max(4, (l.endTime - l.startTime) * pxPerSec);
              const selected = selectedIds.includes(l.id);
              return (
                <div key={l.id} className={cx('relative border-b border-edge/50', selected && 'bg-accent/5')} style={{ height: ROW_H }}>
                  <div
                    data-testid={`timeline-bar-${l.id}`}
                    data-start={l.startTime}
                    data-end={l.endTime}
                    className={cx(
                      'absolute top-1 bottom-1 flex cursor-grab items-center overflow-hidden rounded border text-[10px] font-medium text-white active:cursor-grabbing',
                      BAR_COLORS[l.type],
                      selected && 'ring-2 ring-white/80',
                      !l.visible && 'opacity-40',
                    )}
                    style={{ left, width }}
                    onPointerDown={(e) => onBarDown(e, l, 'move')}
                    onPointerMove={onBarMove}
                    onPointerUp={onBarUp}
                    onPointerCancel={onBarUp}
                    title={`${l.name}: ${l.startTime.toFixed(2)}s → ${l.endTime.toFixed(2)}s`}
                  >
                    <div
                      data-testid="bar-handle-start"
                      className="absolute top-0 left-0 h-full w-2 cursor-ew-resize bg-white/30 hover:bg-white/60"
                      onPointerDown={(e) => onBarDown(e, l, 'start')}
                      onPointerMove={onBarMove}
                      onPointerUp={onBarUp}
                    />
                    <span className="pointer-events-none truncate px-3">
                      {l.name}
                      {l.animation.preset !== 'none' && <span className="ml-1 opacity-80">· {PRESETS[l.animation.preset].label}</span>}
                    </span>
                    <div
                      data-testid="bar-handle-end"
                      className="absolute top-0 right-0 h-full w-2 cursor-ew-resize bg-white/30 hover:bg-white/60"
                      onPointerDown={(e) => onBarDown(e, l, 'end')}
                      onPointerMove={onBarMove}
                      onPointerUp={onBarUp}
                    />
                  </div>
                </div>
              );
            })}
            {rows.length === 0 && <div className="px-4 py-6 text-[12px] text-gray-500">Layers will appear here as tracks. Drag a bar to change when a layer is shown.</div>}
            {/* Playhead */}
            <div className="pointer-events-none absolute top-0 bottom-0 z-20 w-px bg-red-500" style={{ left: playheadX }} data-testid="playhead">
              <div className="absolute -top-0 -left-[5px] h-0 w-0 border-t-[7px] border-r-[5px] border-l-[5px] border-t-red-500 border-r-transparent border-l-transparent" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
