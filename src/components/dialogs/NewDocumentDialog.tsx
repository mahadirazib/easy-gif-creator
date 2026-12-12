import { useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { loadImageFile, IMAGE_ACCEPT_ATTR } from '../../lib/files';
import { loadImage } from '../../engine/imageCache';
import { MAX_DOC_SIZE, MIN_DOC_SIZE } from '../../engine/factory';
import type { BackgroundFit, BackgroundType } from '../../types/document';
import { Button, ColorField, Label, Modal, NumberField, SelectField, cx } from '../ui';

export const PRESETS = [
  { id: 'square', label: 'Square', width: 500, height: 500 },
  { id: 'banner', label: 'Banner', width: 800, height: 600 },
  { id: 'social', label: 'Social Post', width: 1080, height: 1080 },
  { id: 'ad', label: 'Medium Rectangle Ad', width: 300, height: 250 },
  { id: 'leaderboard', label: 'Leaderboard Ad', width: 728, height: 90 },
  { id: 'story', label: 'Story', width: 540, height: 960 },
  { id: 'hd', label: 'HD Landscape', width: 960, height: 540 },
  { id: 'emoji', label: 'Emoji / Sticker', width: 128, height: 128 },
];

export function NewDocumentDialog() {
  const { newDocument, closeDialog, toast } = useEditor.getState();
  const dirty = useEditor((s) => s.dirty);
  const hasLayers = useEditor((s) => s.doc.layers.length > 0);
  const [width, setWidth] = useState(500);
  const [height, setHeight] = useState(500);
  const [bgType, setBgType] = useState<BackgroundType>('color');
  const [bgColor, setBgColor] = useState('#ffffff');
  const [bgImage, setBgImage] = useState<string | null>(null);
  const [bgFit, setBgFit] = useState<BackgroundFit>('cover');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const create = () => {
    if (bgType === 'image' && !bgImage) {
      toast('Choose a background image first, or pick another background type.', 'error');
      return;
    }
    newDocument(width, height, { type: bgType, color: bgColor, image: bgType === 'image' ? bgImage : null, fit: bgFit });
    closeDialog();
  };

  const preview = Math.min(160 / width, 110 / height);

  return (
    <Modal
      title="New document"
      onClose={closeDialog}
      width={640}
      testId="new-document-dialog"
      footer={
        <>
          {(dirty || hasLayers) && <span className="mr-auto text-[12px] text-amber-300">Creating a new document replaces the current one.</span>}
          <Button onClick={closeDialog} data-testid="new-doc-cancel">
            Cancel
          </Button>
          <Button variant="primary" onClick={create} disabled={busy} data-testid="new-doc-create">
            Create
          </Button>
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-[1fr_200px]">
        <div className="space-y-4">
          <div>
            <Label className="mb-1.5">Presets</Label>
            <div className="grid grid-cols-2 gap-1.5">
              {PRESETS.map((p) => {
                const active = p.width === width && p.height === height;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`preset-size-${p.id}`}
                    onClick={() => {
                      setWidth(p.width);
                      setHeight(p.height);
                    }}
                    className={cx(
                      'flex items-center justify-between rounded border px-2.5 py-2 text-left text-[12px] transition-colors',
                      active ? 'border-accent bg-accent/20 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:border-gray-500',
                    )}
                  >
                    <span>{p.label}</span>
                    <span className="text-[11px] text-gray-400 tabular-nums">
                      {p.width}×{p.height}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Width (px)" value={width} min={MIN_DOC_SIZE} max={MAX_DOC_SIZE} onChange={setWidth} testId="new-doc-width" />
            <NumberField label="Height (px)" value={height} min={MIN_DOC_SIZE} max={MAX_DOC_SIZE} onChange={setHeight} testId="new-doc-height" />
          </div>
          <div>
            <Label className="mb-1.5">Background</Label>
            <div className="grid grid-cols-3 gap-1.5">
              {(['color', 'transparent', 'image'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  data-testid={`new-doc-bg-${t}`}
                  onClick={() => {
                    setBgType(t);
                    if (t === 'image' && !bgImage) fileRef.current?.click();
                  }}
                  className={cx(
                    'rounded border px-2 py-2 text-[12px] transition-colors',
                    bgType === t ? 'border-accent bg-accent/20 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:border-gray-500',
                  )}
                >
                  {t === 'color' ? 'Solid color' : t === 'transparent' ? 'Transparent' : 'Image'}
                </button>
              ))}
            </div>
          </div>
          {bgType !== 'transparent' && <ColorField label={bgType === 'image' ? 'Fill behind image' : 'Color'} value={bgColor} onChange={setBgColor} testId="new-doc-bg-fill" />}
          {bgType === 'image' && (
            <div className="grid grid-cols-2 items-end gap-3">
              <Button onClick={() => fileRef.current?.click()} disabled={busy}>
                <ImagePlus size={14} /> {bgImage ? 'Change image' : 'Choose image'}
              </Button>
              <SelectField<BackgroundFit>
                label="Fit"
                value={bgFit}
                onChange={setBgFit}
                options={[
                  { value: 'cover', label: 'Cover (fill)' },
                  { value: 'contain', label: 'Contain (fit)' },
                  { value: 'stretch', label: 'Stretch' },
                ]}
              />
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept={IMAGE_ACCEPT_ATTR}
            className="hidden"
            data-testid="new-doc-bg-file"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setBusy(true);
              try {
                const img = await loadImageFile(file);
                await loadImage(img.src);
                setBgImage(img.src);
                setBgType('image');
              } catch (err) {
                toast(err instanceof Error ? err.message : String(err), 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
        <div className="flex flex-col items-center justify-center rounded border border-edge bg-workspace p-4">
          <div
            className={cx('border border-white/10 shadow-lg', bgType === 'transparent' && 'checkerboard')}
            style={{
              width: width * preview,
              height: height * preview,
              background:
                bgType === 'color'
                  ? bgColor
                  : bgType === 'image' && bgImage
                    ? `${bgColor} url(${JSON.stringify(bgImage)}) center / ${bgFit === 'stretch' ? '100% 100%' : bgFit} no-repeat`
                    : undefined,
            }}
          />
          <div className="mt-3 text-[12px] text-gray-400 tabular-nums">
            {width} × {height} px
          </div>
        </div>
      </div>
    </Modal>
  );
}
