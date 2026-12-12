import { useRef } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { setBackgroundImageFile } from '../../store/actions';
import { IMAGE_ACCEPT_ATTR } from '../../lib/files';
import type { BackgroundFit } from '../../types/document';
import { Button, ColorField, Label, Modal, SelectField, cx } from '../ui';

export function BackgroundDialog() {
  const bg = useEditor((s) => s.doc.background);
  const { setBackground, closeDialog } = useEditor.getState();
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <Modal title="Background" onClose={closeDialog} width={420} testId="background-dialog" footer={<Button variant="primary" onClick={closeDialog}>Done</Button>}>
      <div className="space-y-4">
        <div>
          <Label className="mb-1.5">Type</Label>
          <div className="grid grid-cols-3 gap-1.5">
            {(['color', 'transparent', 'image'] as const).map((t) => (
              <button
                key={t}
                type="button"
                data-testid={`bg-type-${t}`}
                onClick={() => {
                  if (t === 'image' && !bg.image) fileRef.current?.click();
                  else setBackground({ type: t });
                }}
                className={cx(
                  'rounded border px-2 py-2 text-[12px] transition-colors',
                  bg.type === t ? 'border-accent bg-accent/20 text-white' : 'border-edge bg-panel-2 text-gray-300 hover:border-gray-500',
                )}
              >
                {t === 'color' ? 'Solid color' : t === 'transparent' ? 'Transparent' : 'Image'}
              </button>
            ))}
          </div>
        </div>
        {bg.type !== 'transparent' && <ColorField label={bg.type === 'image' ? 'Fill behind image' : 'Color'} value={bg.color} onChange={(color) => setBackground({ color })} testId="bg-color" />}
        <div className="space-y-2">
          <Label>Background image</Label>
          {bg.image && <img src={bg.image} alt="Background" className="max-h-32 w-full rounded border border-edge object-contain" />}
          <div className="flex gap-2">
            <Button onClick={() => fileRef.current?.click()} data-testid="bg-choose-image">
              <ImagePlus size={14} /> {bg.image ? 'Replace image' : 'Choose image'}
            </Button>
            {bg.image && (
              <Button variant="danger" onClick={() => setBackground({ image: null, type: 'color' })}>
                <Trash2 size={14} /> Remove
              </Button>
            )}
          </div>
          {bg.type === 'image' && (
            <SelectField<BackgroundFit>
              label="Fit"
              value={bg.fit}
              onChange={(fit) => setBackground({ fit })}
              options={[
                { value: 'cover', label: 'Cover (fill canvas)' },
                { value: 'contain', label: 'Contain (whole image)' },
                { value: 'stretch', label: 'Stretch' },
              ]}
            />
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={IMAGE_ACCEPT_ATTR}
          className="hidden"
          data-testid="bg-file"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await setBackgroundImageFile(file);
          }}
        />
        <p className="text-[11px] text-gray-500">Tip: you can also drag an image onto the canvas and drop it on “Set as background”.</p>
      </div>
    </Modal>
  );
}
