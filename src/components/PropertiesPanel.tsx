import { AlignCenter, AlignLeft, AlignRight, Bold, Group, Italic, PenTool, Repeat, Ungroup } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { AnimationPreset, ImageLayer, Layer, ShapeKind, ShapeLayer, TextLayer } from '../types/document';
import { EASING_LABELS } from '../engine/easing';
import { LOOP_LABELS, PRESETS, PRESET_ORDER, fitSpeedToLifetime, presetCategory, presetSettings } from '../engine/animation';
import { SHAPE_LABELS, SHAPE_ORDER } from '../engine/shapes';
import { FONT_FAMILIES, FPS_OPTIONS, MAX_DOC_SIZE, MAX_DURATION, MIN_DOC_SIZE, MIN_DURATION, fontLabel } from '../engine/factory';
import { KeyframeSection, KeyToggle } from './KeyframeControls';
import { LineDrawingSection } from './LineDrawing';
import { GradientEditor } from './GradientEditor';
import { resolveLayer } from '../engine/keyframes';
import { selectionGroup } from '../engine/groups';
import { hasMotionPath, pathKeyTimes, simplifyMotionPath } from '../engine/motionPath';
import { useState } from 'react';
import { Button, ColorField, Label, NumberField, Section, SelectField, SliderField, Toggle, cx } from './ui';

export function PropertiesPanel() {
  const selectedIds = useEditor((s) => s.selectedIds);
  const layer = useEditor((s) => (s.selectedIds.length === 1 ? s.doc.layers.find((l) => l.id === s.selectedIds[0]) : undefined));

  const sections = useEditor((s) => s.sections);
  const hasKeyframe = useEditor((s) => s.selectedKeyframe !== null);
  const layerSections = sections.properties || sections.mask || sections.timing || sections.animation;

  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto" data-testid="properties-panel">
      {selectedIds.length === 0 && (sections.properties ? <DocumentProperties /> : <HiddenHint text="Select a layer to see its Mask, Timing and Animation settings." />)}
      {selectedIds.length > 1 && (sections.properties || sections.animation ? <MultiProperties /> : <HiddenHint text="Turn on Properties or Animation above to edit the selected layers." />)}
      {layer && (layerSections || hasKeyframe ? <LayerProperties key={layer.id} raw={layer} /> : null)}
    </div>
  );
}

function HiddenHint({ text }: { text: string }) {
  return (
    <p className="px-4 py-6 text-center text-[12px] leading-relaxed text-gray-500" data-testid="properties-hidden-hint">
      {text}
    </p>
  );
}

function GroupProperties() {
  const doc = useEditor((s) => s.doc);
  const selectedIds = useEditor((s) => s.selectedIds);
  const { groupSelection, ungroupGroups, updateGroup } = useEditor.getState();
  const group = selectionGroup(doc, selectedIds);
  const touched = new Set(doc.layers.filter((l) => selectedIds.includes(l.id) && l.groupId).map((l) => l.groupId));
  return (
    <Section title={group ? 'Group' : 'Grouping'} testId="group-properties">
      {group ? (
        <>
          <div>
            <Label className="mb-0.5">Group name</Label>
            <input className="field" value={group.name} data-testid="group-name-input" onChange={(e) => updateGroup(group.id, { name: e.target.value })} />
          </div>
          <Button size="sm" className="w-full" onClick={() => ungroupGroups([group.id])} data-testid="group-ungroup-btn" title="Ungroup (Ctrl+Shift+G)">
            <Ungroup size={13} /> Ungroup
          </Button>
        </>
      ) : (
        <>
          <Button size="sm" className="w-full" onClick={groupSelection} data-testid="group-create-btn" title="Group (Ctrl+G)">
            <Group size={13} /> Group selected layers
          </Button>
          {touched.size > 0 && (
            <Button size="sm" variant="ghost" className="w-full" onClick={() => ungroupGroups([...touched] as string[])} data-testid="group-ungroup-btn">
              <Ungroup size={13} /> Ungroup ({touched.size} group{touched.size > 1 ? 's' : ''})
            </Button>
          )}
        </>
      )}
      <p className="text-[11px] text-gray-500">Grouped layers select, move, scale, hide and lock together. Double-click a layer on the canvas to pick it out of its group.</p>
    </Section>
  );
}

function DocumentProperties() {
  const doc = useEditor((s) => s.doc);
  const { setDocSize, setBackground, setDuration, setFps, openDialog } = useEditor.getState();
  return (
    <>
      <Section title="Document" testId="doc-properties">
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Width" suffix="px" value={doc.width} min={MIN_DOC_SIZE} max={MAX_DOC_SIZE} onChange={(v) => setDocSize(v, doc.height)} testId="doc-width" />
          <NumberField label="Height" suffix="px" value={doc.height} min={MIN_DOC_SIZE} max={MAX_DOC_SIZE} onChange={(v) => setDocSize(doc.width, v)} testId="doc-height" />
        </div>
      </Section>
      <Section title="Background" actions={<Button size="sm" variant="ghost" onClick={() => openDialog('background')}>More…</Button>}>
        <SelectField
          label="Type"
          value={doc.background.type}
          testId="doc-bg-type"
          options={[
            { value: 'color', label: 'Solid color' },
            { value: 'transparent', label: 'Transparent' },
            { value: 'image', label: 'Image' },
          ]}
          onChange={(type) => (type === 'image' && !doc.background.image ? openDialog('background') : setBackground({ type }))}
        />
        {doc.background.type !== 'transparent' && <ColorField label="Color" value={doc.background.color} onChange={(color) => setBackground({ color })} />}
      </Section>
      <Section title="Animation">
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Duration" suffix="s" value={doc.duration} min={MIN_DURATION} max={MAX_DURATION} step={0.5} precision={2} onChange={setDuration} />
          <SelectField label="FPS" value={doc.fps} options={FPS_OPTIONS.map((f) => ({ value: f, label: `${f} fps` }))} onChange={setFps} />
        </div>
      </Section>
      <div className="px-3 py-4 text-[12px] leading-relaxed text-gray-500">
        Tip: select a layer to edit its properties and add animation effects. Right-click a layer for stacking options.
      </div>
    </>
  );
}

function MultiProperties() {
  const layers = useEditor((s) => s.doc.layers);
  const selectedIds = useEditor((s) => s.selectedIds);
  const selected = layers.filter((l) => selectedIds.includes(l.id));
  const { updateLayers, pushHistory } = useEditor.getState();
  const sections = useEditor((s) => s.sections);
  const applyPreset = (preset: AnimationPreset) => {
    pushHistory();
    const patches: Record<string, Partial<Layer>> = {};
    for (const l of selected) patches[l.id] = { animation: presetSettings(preset, l.endTime - l.startTime) };
    updateLayers(patches, false);
  };
  return (
    <>
      {sections.properties && <GroupProperties />}
      {sections.properties && <Section title={`${selected.length} layers selected`}>
        <p className="text-[12px] text-gray-400">Use the alignment bar above the canvas to align the selected layers to the largest one — e.g. centre text inside a circle.</p>
        <p className="text-[12px] text-gray-400">
          Drag the handles of the dashed box to scale them all together. Hold <kbd className="text-gray-200">Alt</kbd> to scale from the centre, <kbd className="text-gray-200">Shift</kbd> to keep proportions.
        </p>
      </Section>}
      {(sections.properties || sections.animation) && <LineDrawingSection shapes={selected.filter((l): l is ShapeLayer => l.type === 'shape')} />}
      {sections.animation && (
        <Section title="Animation (all selected)">
          <PresetGrid value={selected.every((l) => l.animation.preset === selected[0]?.animation.preset) ? selected[0]?.animation.preset : undefined} onChange={applyPreset} />
        </Section>
      )}
    </>
  );
}

function LayerProperties({ raw }: { raw: Layer }) {
  // Show values as they are at the playhead (keyframes resolved); edits to animated
  // properties are written as keyframes at the playhead by the store.
  const currentTime = useEditor((s) => s.currentTime);
  const layer = resolveLayer(raw, currentTime);
  const { updateLayer } = useEditor.getState();
  const set = (patch: Partial<Layer>) => updateLayer(layer.id, patch);
  const isText = layer.type === 'text';
  const sections = useEditor((s) => s.sections);
  const group = useEditor((s) => (raw.groupId ? s.doc.groups.find((g) => g.id === raw.groupId) : undefined));

  return (
    <>
      <KeyframeSection />
      {sections.properties && (
        <>
          <Section title="Layer" testId="layer-properties">
            <div>
              <Label className="mb-0.5">Name</Label>
              <input className="field" value={layer.name} data-testid="prop-name" onChange={(e) => set({ name: e.target.value })} />
            </div>
            {group && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-gray-400" data-testid="layer-group-note">
                <span className="truncate">
                  In group <b className="text-gray-200">{group.name}</b>
                </span>
                <span className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" onClick={() => useEditor.getState().selectGroup(group.id)} data-testid="select-group">
                    Select group
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => useEditor.getState().placeLayers([layer.id], useEditor.getState().doc.layers.findIndex((l) => l.id === layer.id), null)} title="Take this layer out of the group" data-testid="leave-group">
                    Remove
                  </Button>
                </span>
              </div>
            )}
          </Section>
          <Section title="Transform">
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="X" value={layer.x} precision={1} onChange={(x) => set({ x })} testId="prop-x" labelExtra={<KeyToggle layerId={layer.id} prop="x" />} />
              <NumberField label="Y" value={layer.y} precision={1} onChange={(y) => set({ y })} testId="prop-y" labelExtra={<KeyToggle layerId={layer.id} prop="y" />} />
              <NumberField label="W" value={layer.width} min={1} max={10000} precision={1} disabled={isText} onChange={(width) => set(resizeAroundCenter(layer, width, layer.height))} testId="prop-w" />
              <NumberField label="H" value={layer.height} min={1} max={10000} precision={1} disabled={isText} onChange={(height) => set(resizeAroundCenter(layer, layer.width, height))} testId="prop-h" />
              <NumberField label="Rotation" suffix="°" value={layer.rotation} min={-3600} max={3600} precision={1} onChange={(rotation) => set({ rotation })} testId="prop-rotation" labelExtra={<KeyToggle layerId={layer.id} prop="rotation" />} />
              <NumberField label="Opacity" suffix="%" value={Math.round(layer.opacity * 100)} min={0} max={100} onChange={(v) => set({ opacity: v / 100 })} testId="prop-opacity" labelExtra={<KeyToggle layerId={layer.id} prop="opacity" />} />
              <NumberField label="Scale" suffix="%" value={Math.round(layer.scale * 1000) / 10} min={0} max={1000} step={5} precision={1} onChange={(v) => set({ scale: v / 100 })} testId="prop-scale" labelExtra={<KeyToggle layerId={layer.id} prop="scale" />} />
            </div>
            {isText && <p className="text-[11px] text-gray-500">Text boxes size automatically — change the font size or drag a corner to scale.</p>}
          </Section>
              <MotionPathProperties raw={raw} />
      {layer.type === 'shape' && <ShapeProperties layer={layer} />}
          {layer.type === 'shape' && <LineDrawingSection shapes={[layer]} single={layer} />}
          {layer.type === 'text' && <TextProperties layer={layer} />}
          {layer.type === 'image' && <ImageProperties layer={layer} />}
        </>
      )}
      {sections.mask && <MaskProperties layer={layer} />}
      {sections.timing && <TimingProperties layer={layer} />}
      {sections.animation && <AnimationProperties layer={layer} />}
    </>
  );
}

/** Smoothness + simplification for X/Y keyframed movement. */
function MotionPathProperties({ raw }: { raw: Layer }) {
  const { updateLayer, addKeyframe, pushHistory } = useEditor.getState();
  const [tolerance, setTolerance] = useState(4);
  const hasX = (raw.keyframes.x?.length ?? 0) > 0;
  const hasY = (raw.keyframes.y?.length ?? 0) > 0;
  if (!hasX && !hasY) return null;
  const path = hasMotionPath(raw);
  const keyCount = pathKeyTimes(raw).length;
  const simplified = path ? simplifyMotionPath(raw, tolerance) : null;
  const pct = Math.round(raw.motionSmoothing * 100);
  return (
    <Section title="Motion path" testId="motion-path-properties">
      {!path ? (
        <div className="space-y-2">
          <p className="text-[11px] text-gray-400">Only {hasX ? 'X' : 'Y'} is animated. Animate both X and Y to get a motion path you can smooth and edit on the canvas.</p>
          <Button size="sm" className="w-full" data-testid="motion-animate-both" onClick={() => addKeyframe(raw.id, hasX ? 'y' : 'x')}>
            Animate {hasX ? 'Y' : 'X'} too
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Path style">
            {(
              [
                ['raw', 'Raw path', 0],
                ['smooth', 'Smooth curve', 1],
              ] as const
            ).map(([id, label, value]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={id === 'raw' ? pct === 0 : pct > 0}
                data-testid={`motion-${id}`}
                className={cx('h-7 rounded border text-[11px]', (id === 'raw' ? pct === 0 : pct > 0) ? 'border-accent bg-accent/20 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:bg-panel-3')}
                onClick={() => updateLayer(raw.id, { motionSmoothing: value })}
              >
                {label}
              </button>
            ))}
          </div>
          <SliderField
            label="Smoothness"
            value={raw.motionSmoothing}
            min={0}
            max={1}
            step={0.05}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(motionSmoothing) => updateLayer(raw.id, { motionSmoothing }, `smooth:${raw.id}`)}
            testId="motion-smoothing"
          />
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <NumberField label="Simplify tolerance" suffix="px" value={tolerance} min={0} max={200} step={1} onChange={setTolerance} testId="motion-tolerance" />
            <Button
              size="sm"
              disabled={!simplified}
              data-testid="motion-simplify"
              title="Remove position keyframes that barely change the path"
              onClick={() => {
                if (!simplified) return;
                pushHistory();
                updateLayer(raw.id, { keyframes: { ...raw.keyframes, x: simplified.x, y: simplified.y } }, false);
              }}
            >
              Simplify {simplified ? `(${keyCount} → ${simplified.x.length})` : ''}
            </Button>
          </div>
          <p className="text-[11px] text-gray-500" data-testid="motion-path-info">
            {keyCount} path points. Drag the dots on the canvas to reshape the path. Smoothing keeps each keyframe's timing and easing.
          </p>
        </>
      )}
    </Section>
  );
}

function resizeAroundCenter(layer: Layer, width: number, height: number): Partial<Layer> {
  const cx = layer.x + layer.width / 2;
  const cy = layer.y + layer.height / 2;
  return { width, height, x: Math.round((cx - width / 2) * 100) / 100, y: Math.round((cy - height / 2) * 100) / 100 };
}

function ShapeProperties({ layer }: { layer: ShapeLayer }) {
  const { updateLayer } = useEditor.getState();
  const set = (patch: Partial<ShapeLayer>) => updateLayer(layer.id, patch);
  const isLine = layer.shape === 'line';
  return (
    <Section title="Shape" testId="shape-properties">
      <SelectField<ShapeKind>
        label="Shape"
        value={layer.shape}
        testId="prop-shape-kind"
        options={(layer.pathData ? [...SHAPE_ORDER, 'path' as const] : SHAPE_ORDER).map((k) => ({ value: k, label: SHAPE_LABELS[k] }))}
        onChange={(shape) => set({ shape })}
      />
      {layer.shape === 'path' && (
        <Button size="sm" className="w-full" onClick={() => useEditor.getState().startPathEdit(layer.id)} disabled={layer.locked} title="Move, add, remove and convert points (A, Enter or double-click)" data-testid="prop-edit-points">
          <PenTool size={14} />
          Edit points
        </Button>
      )}
      {layer.shape === 'path' && (
        <Toggle
          label="Even-odd fill (cut holes where outlines overlap)"
          checked={layer.fillRule === 'evenodd'}
          onChange={(v) => set({ fillRule: v ? 'evenodd' : 'nonzero' })}
          testId="prop-fill-rule"
        />
      )}
      {!isLine && (
        <div className="space-y-1.5 rounded border border-edge p-2">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-gray-300">Fill</span>
            <Toggle label="No fill (transparent)" checked={!layer.fillEnabled} onChange={(v) => set({ fillEnabled: !v })} testId="prop-no-fill" />
          </div>
          <GradientEditor
            layer={layer}
            fill={layer}
            solid={layer.fill}
            solidProp="fill"
            onSolidChange={(fill) => set({ fill })}
            disabled={!layer.fillEnabled}
            testPrefix="fill"
            solidTestId="prop-fill"
          />
        </div>
      )}
      <div className="space-y-1.5 rounded border border-edge p-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 text-[12px] font-medium text-gray-300">
            {isLine ? 'Line' : 'Stroke / Outline'} <KeyToggle layerId={layer.id} prop="stroke" />
            <span className="text-[10px] font-normal text-gray-500">width</span> <KeyToggle layerId={layer.id} prop="strokeWidth" />
          </span>
          {!isLine && <Toggle label="Enabled" checked={layer.strokeEnabled} onChange={(strokeEnabled) => set({ strokeEnabled })} testId="prop-stroke-enabled" />}
        </div>
        <div className="grid grid-cols-[1fr_80px] gap-2">
          <ColorField value={layer.stroke} disabled={!isLine && !layer.strokeEnabled} onChange={(stroke) => set({ stroke })} testId="prop-stroke" />
          <NumberField value={layer.strokeWidth} min={0} max={200} suffix="px" disabled={!isLine && !layer.strokeEnabled} onChange={(strokeWidth) => set({ strokeWidth })} testId="prop-stroke-width" />
        </div>
      </div>
      {layer.shape === 'roundRect' && <NumberField label="Corner radius" suffix="px" value={layer.cornerRadius} min={0} max={1000} onChange={(cornerRadius) => set({ cornerRadius })} />}
      {(layer.shape === 'star' || layer.shape === 'polygon') && (
        <div className="grid grid-cols-2 gap-2">
          <NumberField label={layer.shape === 'star' ? 'Points' : 'Sides'} value={layer.points} min={3} max={50} onChange={(points) => set({ points })} />
          {layer.shape === 'star' && <NumberField label="Inner ratio" value={layer.innerRatio} min={0.1} max={0.95} step={0.05} precision={2} onChange={(innerRatio) => set({ innerRatio })} />}
        </div>
      )}
    </Section>
  );
}

const WEIGHTS = [300, 400, 500, 600, 700, 800, 900];

function TextProperties({ layer }: { layer: TextLayer }) {
  const { updateLayer } = useEditor.getState();
  const set = (patch: Partial<TextLayer>) => updateLayer(layer.id, patch);
  const families = FONT_FAMILIES.includes(layer.fontFamily) ? FONT_FAMILIES : [layer.fontFamily, ...FONT_FAMILIES];
  return (
    <Section title="Text" testId="text-properties">
      <div>
        <Label className="mb-0.5">Content</Label>
        <textarea
          className="field h-16 resize-y py-1 leading-snug"
          value={layer.text}
          data-testid="prop-text"
          onChange={(e) => updateLayer(layer.id, { text: e.target.value }, `text:${layer.id}`)}
        />
      </div>
      <SelectField label="Font" value={layer.fontFamily} testId="prop-font" options={families.map((f) => ({ value: f, label: fontLabel(f) }))} onChange={(fontFamily) => set({ fontFamily })} />
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Size" suffix="px" value={layer.fontSize} min={4} max={1000} precision={1} onChange={(fontSize) => set({ fontSize })} testId="prop-font-size" />
        <SelectField label="Weight" value={layer.fontWeight} testId="prop-font-weight" options={WEIGHTS.map((w) => ({ value: w, label: String(w) }))} onChange={(fontWeight) => set({ fontWeight })} />
      </div>
      <div className="space-y-1.5 rounded border border-edge p-2">
        <span className="text-[12px] font-medium text-gray-300">Text fill</span>
        <GradientEditor layer={layer} fill={layer} solid={layer.color} solidProp="color" onSolidChange={(color) => set({ color })} testPrefix="text-fill" solidTestId="prop-text-color" />
      </div>
      <div className="flex items-center gap-1">
        <Button size="icon" variant="ghost" active={layer.fontWeight >= 700} aria-label="Bold" title="Bold" onClick={() => set({ fontWeight: layer.fontWeight >= 700 ? 400 : 700 })}>
          <Bold size={14} />
        </Button>
        <Button size="icon" variant="ghost" active={layer.fontStyle === 'italic'} aria-label="Italic" title="Italic" data-testid="prop-italic" onClick={() => set({ fontStyle: layer.fontStyle === 'italic' ? 'normal' : 'italic' })}>
          <Italic size={14} />
        </Button>
        <div className="mx-1 h-5 w-px bg-edge" />
        {(['left', 'center', 'right'] as const).map((a) => (
          <Button key={a} size="icon" variant="ghost" active={layer.align === a} aria-label={`Align text ${a}`} title={`Align text ${a}`} onClick={() => set({ align: a })}>
            {a === 'left' ? <AlignLeft size={14} /> : a === 'center' ? <AlignCenter size={14} /> : <AlignRight size={14} />}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Line height" value={layer.lineHeight} min={0.5} max={5} step={0.1} precision={2} onChange={(lineHeight) => set({ lineHeight })} />
        <NumberField label="Letter spacing" suffix="px" value={layer.letterSpacing} min={-50} max={200} step={0.5} precision={1} onChange={(letterSpacing) => set({ letterSpacing })} />
      </div>
      <div className="space-y-1.5 rounded border border-edge p-2">
        <Toggle label="Outline / stroke" checked={layer.strokeEnabled} onChange={(strokeEnabled) => set({ strokeEnabled })} testId="prop-text-stroke" />
        {layer.strokeEnabled && (
          <div className="grid grid-cols-[1fr_80px] gap-2">
            <ColorField value={layer.strokeColor} onChange={(strokeColor) => set({ strokeColor })} labelExtra={<KeyToggle layerId={layer.id} prop="strokeColor" />} />
            <NumberField value={layer.strokeWidth} min={0} max={100} suffix="px" onChange={(strokeWidth) => set({ strokeWidth })} labelExtra={<KeyToggle layerId={layer.id} prop="strokeWidth" />} />
          </div>
        )}
      </div>
      <div className="space-y-1.5 rounded border border-edge p-2">
        <Toggle label="Shadow" checked={layer.shadowEnabled} onChange={(shadowEnabled) => set({ shadowEnabled })} testId="prop-text-shadow" />
        {layer.shadowEnabled && (
          <>
            <ColorField value={layer.shadowColor} onChange={(shadowColor) => set({ shadowColor })} />
            <div className="grid grid-cols-3 gap-2">
              <NumberField label="Blur" value={layer.shadowBlur} min={0} max={100} onChange={(shadowBlur) => set({ shadowBlur })} />
              <NumberField label="X" value={layer.shadowOffsetX} min={-100} max={100} onChange={(shadowOffsetX) => set({ shadowOffsetX })} />
              <NumberField label="Y" value={layer.shadowOffsetY} min={-100} max={100} onChange={(shadowOffsetY) => set({ shadowOffsetY })} />
            </div>
          </>
        )}
      </div>
    </Section>
  );
}

function ImageProperties({ layer }: { layer: ImageLayer }) {
  const doc = useEditor((s) => s.doc);
  const { updateLayer } = useEditor.getState();
  return (
    <Section title="Image">
      <p className="text-[12px] text-gray-400">
        Original size: {layer.naturalWidth} × {layer.naturalHeight}px
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" onClick={() => updateLayer(layer.id, resizeAroundCenter(layer, layer.naturalWidth, layer.naturalHeight))}>Original size</Button>
        <Button
          size="sm"
          data-testid="image-fill-canvas"
          onClick={() => {
            const s = Math.max(doc.width / layer.naturalWidth, doc.height / layer.naturalHeight);
            const w = Math.round(layer.naturalWidth * s);
            const h = Math.round(layer.naturalHeight * s);
            updateLayer(layer.id, { width: w, height: h, x: Math.round((doc.width - w) / 2), y: Math.round((doc.height - h) / 2), rotation: 0 });
          }}
        >
          Fill canvas
        </Button>
      </div>
    </Section>
  );
}

function MaskProperties({ layer }: { layer: Layer }) {
  const layers = useEditor((s) => s.doc.layers);
  const { updateLayer, updateLayers, select } = useEditor.getState();
  const others = layers.filter((l) => l.id !== layer.id).reverse(); // top-most first, like the Layers panel
  const mask = layer.maskId ? layers.find((l) => l.id === layer.maskId && l.id !== layer.id) : undefined;
  const maskedBy = layers.filter((l) => l.maskId === layer.id && l.id !== layer.id);

  const setMask = (maskId: string) => {
    if (!maskId) {
      updateLayer(layer.id, { maskId: null });
      return;
    }
    // Two layers masking each other would both disappear: break the loop.
    const target = layers.find((l) => l.id === maskId);
    const patches: Record<string, Partial<Layer>> = { [layer.id]: { maskId } };
    if (target?.maskId === layer.id) patches[target.id] = { maskId: null };
    updateLayers(patches);
  };

  return (
    <Section title="Mask" testId="mask-properties">
      {maskedBy.length > 0 && (
        <div className="space-y-1.5 rounded border border-sky-500/40 bg-sky-500/10 p-2 text-[11px] leading-snug text-sky-100" data-testid="mask-source-note">
          <p>
            This layer is a <b>mask</b> for {maskedBy.map((l) => `“${l.name}”`).join(', ')}. It isn't drawn itself — its shape, opacity and animation decide what shows. It's
            ghosted on the canvas while selected.
          </p>
          <Button size="sm" onClick={() => updateLayers(Object.fromEntries(maskedBy.map((l) => [l.id, { maskId: null }])))} data-testid="mask-release">
            Stop using as mask
          </Button>
        </div>
      )}
      <SelectField
        label="Mask with layer"
        value={mask?.id ?? ''}
        testId="prop-mask"
        options={[{ value: '', label: 'None' }, ...others.map((l) => ({ value: l.id, label: l.name }))]}
        onChange={setMask}
      />
      {mask && (
        <>
          <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Mask mode">
            {(
              [
                ['inside', 'Show inside', 'Only the parts inside the mask are visible'],
                ['outside', 'Cut out', 'The mask punches a hole in this layer'],
              ] as const
            ).map(([mode, label, title]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={layer.maskMode === mode}
                title={title}
                data-testid={`mask-mode-${mode}`}
                className={cx('h-7 rounded border text-[11px]', layer.maskMode === mode ? 'border-accent bg-accent/20 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:bg-panel-3')}
                onClick={() => updateLayer(layer.id, { maskMode: mode })}
              >
                {label}
              </button>
            ))}
          </div>
          <Button size="sm" variant="ghost" className="w-full" onClick={() => select([mask.id])} data-testid="mask-select">
            Select mask layer “{mask.name}”
          </Button>
        </>
      )}
      {!mask && maskedBy.length === 0 && <p className="text-[11px] text-gray-500">Pick a layer to use as a stencil, e.g. a circle to crop a photo, or text to cut out of a shape.</p>}
    </Section>
  );
}

function TimingProperties({ layer }: { layer: Layer }) {
  const duration = useEditor((s) => s.doc.duration);
  const fps = useEditor((s) => s.doc.fps);
  const { updateLayer } = useEditor.getState();
  const minLen = 1 / fps;
  return (
    <Section title="Timing & fades" testId="timing-properties">
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Start"
          suffix="s"
          value={layer.startTime}
          min={0}
          max={Math.max(0, layer.endTime - minLen)}
          step={0.1}
          precision={2}
          onChange={(startTime) => updateLayer(layer.id, { startTime })}
          testId="prop-start"
        />
        <NumberField
          label="End"
          suffix="s"
          value={layer.endTime}
          min={Math.min(duration, layer.startTime + minLen)}
          max={duration}
          step={0.1}
          precision={2}
          onChange={(endTime) => updateLayer(layer.id, { endTime })}
          testId="prop-end"
        />
      </div>
      <Button size="sm" className="w-full" onClick={() => updateLayer(layer.id, { startTime: 0, endTime: duration })}>
        Span full duration
      </Button>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Fade in"
          suffix="s"
          value={layer.fadeIn}
          min={0}
          max={Math.max(0, layer.endTime - layer.startTime)}
          step={0.1}
          precision={2}
          onChange={(fadeIn) => updateLayer(layer.id, { fadeIn })}
          testId="prop-fade-in"
        />
        <NumberField
          label="Fade out"
          suffix="s"
          value={layer.fadeOut}
          min={0}
          max={Math.max(0, layer.endTime - layer.startTime)}
          step={0.1}
          precision={2}
          onChange={(fadeOut) => updateLayer(layer.id, { fadeOut })}
          testId="prop-fade-out"
        />
      </div>
      <p className="text-[11px] text-gray-500">Fades stack on top of the animation effect and keyframes.</p>
    </Section>
  );
}

function PresetGrid({ value, onChange }: { value?: AnimationPreset; onChange: (p: AnimationPreset) => void }) {
  return (
    <div className="grid grid-cols-3 gap-1" data-testid="animation-presets">
      {PRESET_ORDER.map((p) => (
        <button
          key={p}
          type="button"
          data-testid={`preset-${p}`}
          aria-pressed={value === p}
          title={PRESETS[p].description}
          onClick={() => onChange(p)}
          className={cx(
            'h-8 truncate rounded border px-1 text-[11px] transition-colors',
            value === p ? 'border-accent bg-accent/25 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:border-gray-500 hover:text-white',
          )}
        >
          {PRESETS[p].label}
        </button>
      ))}
    </div>
  );
}

function AnimationProperties({ layer }: { layer: Layer }) {
  const { updateAnimation, updateLayer } = useEditor.getState();
  const a = layer.animation;
  const lifetime = layer.endTime - layer.startTime - a.delay;
  const category = presetCategory(a.preset);
  const cycles = a.speed * lifetime;
  const seamless = category !== 'periodic' || a.loop === 'once' || Math.abs(cycles - Math.round(cycles)) < 0.01;

  return (
    <Section title="Animation effect" testId="animation-properties">
      <PresetGrid value={a.preset} onChange={(preset) => updateLayer(layer.id, { animation: presetSettings(preset, layer.endTime - layer.startTime) }, `preset:${layer.id}`)} />
      {a.preset !== 'none' && (
        <div className="space-y-2 pt-1">
          <p className="text-[11px] text-gray-500">{PRESETS[a.preset].description}.</p>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label={category === 'periodic' ? 'Speed (cycles/s)' : 'Speed (1/duration)'}
              value={a.speed}
              min={0.05}
              max={20}
              step={0.1}
              precision={3}
              onChange={(speed) => updateAnimation(layer.id, { speed })}
              testId="anim-speed"
            />
            <NumberField label="Delay" suffix="s" value={a.delay} min={0} max={Math.max(0, layer.endTime - layer.startTime)} step={0.1} precision={2} onChange={(delay) => updateAnimation(layer.id, { delay })} />
          </div>
          <SliderField label="Intensity" value={a.intensity} min={0} max={3} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(intensity) => updateAnimation(layer.id, { intensity })} testId="anim-intensity" />
          <div className="grid grid-cols-2 gap-2">
            <SelectField label="Easing" value={a.easing} testId="anim-easing" options={Object.entries(EASING_LABELS).map(([value, label]) => ({ value: value as keyof typeof EASING_LABELS, label }))} onChange={(easing) => updateAnimation(layer.id, { easing })} />
            <SelectField label="Loop" value={a.loop} testId="anim-loop" options={Object.entries(LOOP_LABELS).map(([value, label]) => ({ value: value as keyof typeof LOOP_LABELS, label }))} onChange={(loop) => updateAnimation(layer.id, { loop })} />
          </div>
          {!seamless && (
            <div className="flex items-center justify-between gap-2 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
              <span>
                {cycles.toFixed(2)} cycles — the GIF loop may jump.
              </span>
              <Button size="sm" variant="ghost" onClick={() => updateAnimation(layer.id, { speed: fitSpeedToLifetime(a.speed, lifetime) })} data-testid="anim-fit-loop">
                <Repeat size={12} /> Fit
              </Button>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
