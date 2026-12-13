import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown, ChevronRight, Pause, Play, Repeat, Square, X } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { frameCount } from '../engine/renderer';
import { PRESETS } from '../engine/animation';
import { FPS_OPTIONS, MAX_DURATION, MIN_DURATION } from '../engine/factory';
import { KEY_PROPS_BY_TYPE, KEY_PROP_META } from '../engine/keyframes';
import type { Keyframe, KeyframeTracks, KeyProp, Layer } from '../types/document';
import { KeyToggle } from './KeyframeControls';
import { Button, NumberField, SelectField, cx } from './ui';

const LABEL_W = 184;
const ROW_H = 28;
const SUB_H = 24;
/** Left padding inside the track area, in px. */
const PAD = 8;

const BAR_COLORS: Record<Layer['type'], string> = {
  text: 'bg-sky-500/70 border-sky-300/70',
  shape: 'bg-rose-500/70 border-rose-300/70',
  image: 'bg-emerald-500/70 border-emerald-300/70',
};

type BarDrag = {
  id: string;
  mode: 'move' | 'start' | 'end';
  startX: number;
  origStart: number;
  origEnd: number;
  origKeyframes: KeyframeTracks;
  pushed: boolean;
};

type KeyDrag = { layer: Layer; prop: KeyProp; kf: Keyframe; startX: number; pushed: boolean };

export function Timeline() {
  const doc = useEditor((s) => s.doc);
  const currentTime = useEditor((s) => s.currentTime);
  const isPlaying = useEditor((s) => s.isPlaying);
  const selectedIds = useEditor((s) => s.selectedIds);
  const { togglePlay, stop, setLoop, setDuration, setFps, setTime, select, toggleSelect, updateLayer, pushHistory } = useEditor.getState();

  const trackRef = useRef<HTMLDivElement>(null);
  const [trackW, setTrackW] = useState(600);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const barDrag = useRef<BarDrag | null>(null);
  const keyDrag = useRef<KeyDrag | null>(null);
  const scrubbing = useRef(false);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTrackW(Math.max(100, el.clientWidth - PAD - 20)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pxPerSec = trackW / doc.duration;
  const frames = frameCount(doc.duration, doc.fps);
  const frameIdx = Math.min(frames - 1, Math.round(currentTime * doc.fps));
  const frameDur = 1 / doc.fps;
  const snap = (t: number) => Math.round(t * doc.fps) / doc.fps;
  const xOf = (t: number) => PAD + t * pxPerSec;

  const timeAt = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    return Math.min(doc.duration, Math.max(0, (clientX - r.left - PAD) / pxPerSec));
  };

  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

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
    barDrag.current = { id: layer.id, mode, startX: e.clientX, origStart: layer.startTime, origEnd: layer.endTime, origKeyframes: layer.keyframes, pushed: false };
  };
  const onBarMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = barDrag.current;
    if (!d) return;
    e.stopPropagation();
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
      // Keyframes are stored relative to the start, so they travel with the bar.
      updateLayer(d.id, { startTime: start, endTime: end }, false);
    } else if (d.mode === 'start') {
      start = snap(Math.min(d.origEnd - frameDur, Math.max(0, d.origStart + dt)));
      // Trimming the start must not move keyframes in absolute time.
      const shift = start - d.origStart;
      const keyframes: KeyframeTracks = {};
      for (const [prop, track] of Object.entries(d.origKeyframes) as [KeyProp, Keyframe[]][]) {
        keyframes[prop] = track.map((k) => ({ ...k, time: Math.round((k.time - shift) * 10000) / 10000 }));
      }
      updateLayer(d.id, { startTime: start, keyframes }, false);
    } else {
      end = snap(Math.max(d.origStart + frameDur, Math.min(doc.duration, d.origEnd + dt)));
      updateLayer(d.id, { endTime: end }, false);
    }
  };
  const onBarUp = () => {
    barDrag.current = null;
  };

  // ---- keyframe dragging ----
  const onKeyDown = (e: ReactPointerEvent<HTMLButtonElement>, layer: Layer, prop: KeyProp, kf: Keyframe) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const s = useEditor.getState();
    s.pause();
    if (!s.selectedIds.includes(layer.id)) s.select([layer.id]);
    s.selectKeyframe({ layerId: layer.id, prop, id: kf.id });
    setTime(layer.startTime + kf.time);
    keyDrag.current = { layer, prop, kf, startX: e.clientX, pushed: false };
  };
  const onKeyMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = keyDrag.current;
    if (!d) return;
    if (!d.pushed) {
      if (Math.abs(e.clientX - d.startX) < 3) return;
      d.pushed = true;
      pushHistory();
    }
    const abs = snap(Math.min(doc.duration, Math.max(0, d.layer.startTime + d.kf.time + (e.clientX - d.startX) / pxPerSec)));
    useEditor.getState().updateKeyframe(d.layer.id, d.prop, d.kf.id, { time: abs - d.layer.startTime }, false);
    setTime(abs);
  };
  const onKeyUp = () => {
    keyDrag.current = null;
  };

  // Ruler ticks: choose a step that leaves ≥ 50px between labels.
  const steps = [0.1, 0.25, 0.5, 1, 2, 5];
  const step = steps.find((s) => s * pxPerSec >= 50) ?? 5;
  const ticks: number[] = [];
  for (let t = 0; t <= doc.duration + 1e-6; t += step) ticks.push(Math.round(t * 1000) / 1000);

  const rows = doc.layers.slice().reverse();

  return (
    <section className="flex h-64 shrink-0 flex-col border-t border-edge bg-panel" data-testid="timeline">
      {/* Controls */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-edge px-3">
        <Button variant={isPlaying ? 'default' : 'primary'} size="sm" onClick={togglePlay} data-testid="btn-play" aria-label={isPlaying ? 'Pause' : 'Play'} title="Play / Pause (Space)">
          {isPlaying ? <Pause size={14} /> : <Play size={14} />}
          {isPlaying ? 'Pause' : 'Play'}
        </Button>
        <Button size="sm" onClick={stop} data-testid="btn-stop" aria-label="Stop" title="Stop and reset to frame 0 (Home)">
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
      <div className="scroll-thin relative min-h-0 flex-1 overflow-y-auto" data-testid="timeline-body">
        <div className="relative">
          {/* Ruler */}
          <div className="sticky top-0 z-20 flex h-6 border-b border-edge bg-panel-2">
            <div className="shrink-0 border-r border-edge bg-panel" style={{ width: LABEL_W }} />
            <div
              ref={trackRef}
              className="relative min-w-0 flex-1 cursor-ew-resize"
              data-testid="timeline-ruler"
              onPointerDown={onRulerDown}
              onPointerMove={onRulerMove}
              onPointerUp={onRulerUp}
              onPointerCancel={onRulerUp}
            >
              {ticks.map((t) => (
                <div key={t} className="absolute top-0 h-full" style={{ left: xOf(t) }}>
                  <div className="h-2 w-px bg-gray-500" />
                  <span className="absolute top-2 -translate-x-1/2 text-[10px] text-gray-400 tabular-nums">{Number.isInteger(t) ? `${t}s` : t.toFixed(step < 0.5 ? 2 : 1)}</span>
                </div>
              ))}
            </div>
          </div>

          {rows.length === 0 && <div className="px-4 py-6 text-[12px] text-gray-500">Layers will appear here as tracks. Drag a bar to change when a layer is shown.</div>}

          {rows.map((l) => {
            const selected = selectedIds.includes(l.id);
            const open = expanded.has(l.id);
            const animatedProps = KEY_PROPS_BY_TYPE[l.type].filter((p) => (l.keyframes[p]?.length ?? 0) > 0);
            const allKeyTimes = [...new Set(animatedProps.flatMap((p) => l.keyframes[p]!.map((k) => Math.round(k.time * 1000) / 1000)))];
            const left = xOf(l.startTime);
            const width = Math.max(4, (l.endTime - l.startTime) * pxPerSec);
            return (
              <div key={l.id} data-testid={`timeline-layer-${l.id}`}>
                {/* Main row */}
                <div className={cx('flex border-b border-edge/50', selected && 'bg-accent/5')} style={{ height: ROW_H }}>
                  <div
                    onClick={(e) => (e.shiftKey ? toggleSelect(l.id) : select([l.id]))}
                    className={cx(
                      'sticky left-0 z-10 flex shrink-0 cursor-pointer items-center gap-1 border-r border-edge pr-2 pl-1 text-[12px]',
                      selected ? 'bg-[#2b2c4a] text-white' : 'bg-panel text-gray-400 hover:bg-panel-3',
                      !l.visible && 'opacity-50',
                    )}
                    style={{ width: LABEL_W }}
                  >
                    <button
                      type="button"
                      data-testid={`timeline-expand-${l.id}`}
                      aria-expanded={open}
                      aria-label={open ? 'Collapse keyframes' : 'Expand keyframes'}
                      title={open ? 'Hide keyframes' : 'Show keyframes & fades'}
                      className="rounded p-0.5 text-gray-400 hover:bg-white/10 hover:text-white"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleExpanded(l.id);
                      }}
                    >
                      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                    <span className="truncate">{l.name}</span>
                    {animatedProps.length > 0 && <span className="ml-auto shrink-0 text-[10px] text-sky-400">◆{animatedProps.length}</span>}
                  </div>
                  <div className="relative min-w-0 flex-1">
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
                      {l.fadeIn > 0 && (
                        <div className="pointer-events-none absolute top-0 left-0 h-full bg-gradient-to-r from-black/60 to-transparent" style={{ width: Math.min(width, l.fadeIn * pxPerSec) }} data-testid="bar-fade-in" />
                      )}
                      {l.fadeOut > 0 && (
                        <div className="pointer-events-none absolute top-0 right-0 h-full bg-gradient-to-l from-black/60 to-transparent" style={{ width: Math.min(width, l.fadeOut * pxPerSec) }} data-testid="bar-fade-out" />
                      )}
                      <div
                        data-testid="bar-handle-start"
                        className="absolute top-0 left-0 z-10 h-full w-2 cursor-ew-resize bg-white/30 hover:bg-white/60"
                        onPointerDown={(e) => onBarDown(e, l, 'start')}
                        onPointerMove={onBarMove}
                        onPointerUp={onBarUp}
                      />
                      <span className="pointer-events-none relative truncate px-3">
                        {l.name}
                        {l.animation.preset !== 'none' && <span className="ml-1 opacity-80">· {PRESETS[l.animation.preset].label}</span>}
                      </span>
                      <div
                        data-testid="bar-handle-end"
                        className="absolute top-0 right-0 z-10 h-full w-2 cursor-ew-resize bg-white/30 hover:bg-white/60"
                        onPointerDown={(e) => onBarDown(e, l, 'end')}
                        onPointerMove={onBarMove}
                        onPointerUp={onBarUp}
                      />
                    </div>
                    {/* Collapsed summary of keyframe times. */}
                    {!open &&
                      allKeyTimes.map((t) => (
                        <div
                          key={t}
                          className="pointer-events-none absolute bottom-0 h-1.5 w-1.5 -translate-x-1/2 rotate-45 bg-white"
                          style={{ left: xOf(l.startTime + t) }}
                        />
                      ))}
                  </div>
                </div>

                {/* Expanded: fades + keyframe tracks */}
                {open && (
                  <>
                    <SubRow label="Fade in / out" testId={`timeline-fades-${l.id}`}>
                      <div className="flex h-full items-center gap-1 px-2">
                        <div className="w-20">
                          <NumberField value={l.fadeIn} min={0} max={Math.max(0, l.endTime - l.startTime)} step={0.1} precision={2} suffix="in" onChange={(fadeIn) => updateLayer(l.id, { fadeIn })} testId={`timeline-fade-in-${l.id}`} />
                        </div>
                        <div className="w-20">
                          <NumberField value={l.fadeOut} min={0} max={Math.max(0, l.endTime - l.startTime)} step={0.1} precision={2} suffix="out" onChange={(fadeOut) => updateLayer(l.id, { fadeOut })} testId={`timeline-fade-out-${l.id}`} />
                        </div>
                      </div>
                    </SubRow>
                    {animatedProps.map((prop) => (
                      <SubRow
                        key={prop}
                        testId={`timeline-track-${l.id}-${prop}`}
                        label={
                          <span className="flex min-w-0 flex-1 items-center gap-1">
                            <KeyToggle layerId={l.id} prop={prop} />
                            <span className="truncate">{KEY_PROP_META[prop].label}</span>
                            <button
                              type="button"
                              title={`Stop animating ${KEY_PROP_META[prop].label}`}
                              aria-label={`Remove all ${KEY_PROP_META[prop].label} keyframes`}
                              data-testid={`timeline-clear-${prop}`}
                              className="ml-auto rounded p-0.5 text-gray-500 hover:bg-white/10 hover:text-white"
                              onClick={() => useEditor.getState().clearTrack(l.id, prop)}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        }
                        onTrackDoubleClick={(clientX) => {
                          const t = snap(timeAt(clientX));
                          useEditor.getState().addKeyframe(l.id, prop, t);
                          setTime(t);
                        }}
                      >
                        <div className="pointer-events-none absolute top-1/2 h-px bg-white/10" style={{ left, width }} />
                        {l.keyframes[prop]!.map((kf) => (
                          <KeyDiamond
                            key={kf.id}
                            layer={l}
                            prop={prop}
                            kf={kf}
                            x={xOf(l.startTime + kf.time)}
                            onPointerDown={onKeyDown}
                            onPointerMove={onKeyMove}
                            onPointerUp={onKeyUp}
                          />
                        ))}
                      </SubRow>
                    ))}
                    <SubRow
                      label={
                        <select
                          className="field h-6 text-[11px]"
                          value=""
                          data-testid={`timeline-add-prop-${l.id}`}
                          onChange={(e) => {
                            const prop = e.target.value as KeyProp;
                            e.target.blur();
                            if (!prop) return;
                            useEditor.getState().addKeyframe(l.id, prop);
                          }}
                        >
                          <option value="">+ Add keyframe…</option>
                          {KEY_PROPS_BY_TYPE[l.type]
                            .filter((p) => !animatedProps.includes(p))
                            .map((p) => (
                              <option key={p} value={p}>
                                {KEY_PROP_META[p].label}
                              </option>
                            ))}
                        </select>
                      }
                    >
                      <div className="flex h-full items-center px-2 text-[10px] text-gray-500">
                        Adds a keyframe at the playhead. Move the playhead and change the value to add more · double-click a track to add one there.
                      </div>
                    </SubRow>
                  </>
                )}
              </div>
            );
          })}

          {/* Playhead */}
          <div className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-red-500" style={{ left: LABEL_W + xOf(currentTime) }} data-testid="playhead">
            <div className="absolute top-0 -left-[5px] h-0 w-0 border-t-[7px] border-r-[5px] border-l-[5px] border-t-red-500 border-r-transparent border-l-transparent" />
          </div>
        </div>
      </div>
    </section>
  );
}

function SubRow({
  label,
  children,
  testId,
  onTrackDoubleClick,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
  onTrackDoubleClick?: (clientX: number) => void;
}) {
  return (
    <div className="flex border-b border-edge/40 bg-black/15" style={{ height: SUB_H }} data-testid={testId}>
      <div className="sticky left-0 z-10 flex shrink-0 items-center border-r border-edge bg-[#1a1b20] pr-1 pl-5 text-[11px] text-gray-300" style={{ width: LABEL_W }}>
        {label}
      </div>
      <div className="relative min-w-0 flex-1" onDoubleClick={onTrackDoubleClick ? (e) => onTrackDoubleClick(e.clientX) : undefined}>
        {children}
      </div>
    </div>
  );
}

function KeyDiamond({
  layer,
  prop,
  kf,
  x,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  layer: Layer;
  prop: KeyProp;
  kf: Keyframe;
  x: number;
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>, layer: Layer, prop: KeyProp, kf: Keyframe) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: () => void;
}) {
  const selected = useEditor((s) => s.selectedKeyframe?.id === kf.id && s.selectedKeyframe.layerId === layer.id && s.selectedKeyframe.prop === prop);
  const meta = KEY_PROP_META[prop];
  const valueLabel = meta.kind === 'color' ? String(kf.value) : `${Math.round(Number(kf.value) * meta.display * 10) / 10}${meta.suffix ?? ''}`;
  const t = layer.startTime + kf.time;
  return (
    <button
      type="button"
      data-testid="keyframe"
      data-time={Math.round(t * 1000) / 1000}
      data-value={String(kf.value)}
      title={`${meta.label} = ${valueLabel} at ${t.toFixed(2)}s (${kf.easing === 'hold' ? 'hold' : kf.easing}) — drag to move, Del to delete`}
      className={cx(
        'absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-ew-resize border',
        selected ? 'border-white bg-amber-400' : 'border-sky-200 bg-sky-500 hover:bg-sky-300',
        kf.easing === 'hold' && 'rounded-none',
      )}
      style={{ left: x }}
      onPointerDown={(e) => onPointerDown(e, layer, prop, kf)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {meta.kind === 'color' && <span className="absolute inset-0.5" style={{ background: String(kf.value) }} />}
    </button>
  );
}
