import { useEditor } from './editorStore';
import { createImageLayer, createShapeLayer, createTextLayer } from '../engine/factory';
import { documentImageSources } from '../engine/renderer';
import { loadImage, preloadImages } from '../engine/imageCache';
import { downloadBlob, isImageFile, isProjectFile, loadImageFile, readFileAsText } from '../lib/files';
import { parseProject, ProjectError, serializeProject } from '../lib/project';
import type { Point } from '../engine/geometry';
import type { ShapeKind } from '../types/document';
import { isSvgFile, svgToLayers, SvgImportError } from '../lib/svgImport';
import { loadIconSvg, type IconRef } from '../lib/icons';
import { MAX_IMAGE_BYTES } from '../lib/files';

const store = () => useEditor.getState();

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Adds image files as new layers; `at` centres the (first) image on a document point. */
export async function addImageFiles(files: File[], at?: Point): Promise<void> {
  const images = files.filter(isImageFile);
  if (images.length === 0) {
    store().toast('No supported image files found (PNG, JPG, SVG, WebP, GIF).', 'error');
    return;
  }
  for (const [i, file] of images.entries()) {
    try {
      if (isSvgFile(file) && (await addSvgAsShapes(file, at, i))) continue;
      const img = await loadImageFile(file);
      await loadImage(img.src);
      const doc = store().doc;
      const layer = createImageLayer(doc, img.src, img.width, img.height, {
        name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || undefined,
      });
      if (at) {
        layer.x = Math.round(at.x - layer.width / 2 + i * 16);
        layer.y = Math.round(at.y - layer.height / 2 + i * 16);
      }
      store().addLayer(layer);
    } catch (err) {
      store().toast(errorMessage(err), 'error');
    }
  }
}

/**
 * Converts an SVG file into editable shape / text layers (grouped when there are
 * several). Returns false when the file should be added as a plain image instead.
 */
export async function addSvgAsShapes(file: File, at?: Point, offsetIndex = 0): Promise<boolean> {
  if (file.size > MAX_IMAGE_BYTES) return false;
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'SVG';
  return addSvgSource(await readFileAsText(file), name, at, offsetIndex);
}

/**
 * Adds an icon from the icon library as editable shapes (grouped when it has
 * several parts), about a third of the canvas, in `color`.
 */
export async function addIcon(ref: IconRef, color: string, at?: Point): Promise<boolean> {
  try {
    const svg = await loadIconSvg(ref, color);
    return addSvgSource(svg, ref.name.replace(/-/g, ' ').slice(0, 40), at, 0, 0.35, true);
  } catch (err) {
    store().toast(errorMessage(err), 'error');
    return false;
  }
}

function addSvgSource(source: string, name: string, at?: Point, offsetIndex = 0, fitShare = 0.8, isIcon = false): boolean {
  let result;
  try {
    result = svgToLayers(source, store().doc, fitShare);
  } catch (err) {
    if (isIcon) {
      store().toast(`Couldn't add the icon “${name}”.`, 'error');
      return true;
    }
    if (err instanceof SvgImportError) store().toast(`${err.message} Added “${name}” as an image instead.`, 'info');
    return false;
  }
  const { layers, skipped } = result;
  if (layers.length === 0) {
    if (isIcon) {
      store().toast(`The icon “${name}” has no shapes that can be edited.`, 'error');
      return true;
    }
    store().toast(`“${name}” has no shapes that can be edited — added it as an image instead.`, 'info');
    return false;
  }
  if (at) {
    // Centre the artwork on the drop point.
    const x0 = Math.min(...layers.map((l) => l.x));
    const y0 = Math.min(...layers.map((l) => l.y));
    const x1 = Math.max(...layers.map((l) => l.x + l.width));
    const y1 = Math.max(...layers.map((l) => l.y + l.height));
    const dx = Math.round(at.x - (x0 + x1) / 2 + offsetIndex * 16);
    const dy = Math.round(at.y - (y0 + y1) / 2 + offsetIndex * 16);
    for (const l of layers) {
      l.x += dx;
      l.y += dy;
    }
  }
  if (layers.length === 1) layers[0].name = name;
  store().addLayers(layers, name);
  const what = layers.length === 1 ? 'an editable shape' : `${layers.length} editable layers (grouped)`;
  if (isIcon) {
    store().toast(`Added the “${name}” icon as ${what}.`, 'success');
    return true;
  }
  store().toast(`Imported “${name}” as ${what}.${skipped.length ? ` Skipped: ${skipped.join(', ')}.` : ''}`, 'success');
  return true;
}

export async function setBackgroundImageFile(file: File): Promise<void> {
  try {
    const img = await loadImageFile(file);
    await loadImage(img.src);
    store().setBackground({ type: 'image', image: img.src }, 'background-image');
    store().toast('Background image set', 'success');
  } catch (err) {
    store().toast(errorMessage(err), 'error');
  }
}

export function addText(at?: Point, text = 'Your text'): string {
  const doc = store().doc;
  const layer = createTextLayer(doc, text);
  if (at) {
    layer.x = Math.round(at.x - layer.width / 2);
    layer.y = Math.round(at.y - layer.height / 2);
  }
  store().addLayer(layer);
  return layer.id;
}

export function addShape(shape: ShapeKind, rect?: { x: number; y: number; width: number; height: number }): string {
  const doc = store().doc;
  const layer = createShapeLayer(doc, shape, rect ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) } : {});
  store().addLayer(layer);
  return layer.id;
}

export function saveProject(): void {
  const { doc } = store();
  const json = serializeProject(doc);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  downloadBlob(new Blob([json], { type: 'application/json' }), `motion-project-${doc.width}x${doc.height}-${stamp}.json`);
  store().markSaved();
  store().toast('Project saved', 'success');
}

export async function openProjectFile(file: File): Promise<boolean> {
  try {
    const text = await readFileAsText(file);
    const doc = parseProject(text);
    await preloadImages(documentImageSources(doc));
    store().loadDocument(doc);
    store().closeDialog();
    store().toast(`Opened "${file.name}"`, 'success');
    return true;
  } catch (err) {
    store().toast(err instanceof ProjectError ? err.message : `Could not open project: ${errorMessage(err)}`, 'error');
    return false;
  }
}

/** Routes dropped files: a project JSON opens, images become layers or the background. */
export async function handleDroppedFiles(files: File[], mode: 'layer' | 'background', at?: Point): Promise<void> {
  const project = files.find(isProjectFile);
  if (project) {
    await openProjectFile(project);
    return;
  }
  if (mode === 'background') {
    const img = files.find(isImageFile);
    if (!img) {
      store().toast('Drop an image file to use as the background.', 'error');
      return;
    }
    await setBackgroundImageFile(img);
    return;
  }
  await addImageFiles(files, at);
}
