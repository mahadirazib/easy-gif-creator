/**
 * Decoded-image cache keyed by src (data URL). The renderer reads synchronously;
 * anything not yet decoded is skipped and listeners are notified once it loads.
 */

type Entry = { img: HTMLImageElement; ready: boolean; promise: Promise<HTMLImageElement> };

const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();

export function onImageLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  const existing = cache.get(src);
  if (existing) return existing.promise;
  const img = new Image();
  const entry = { img, ready: false } as Entry;
  entry.promise = new Promise<HTMLImageElement>((resolve, reject) => {
    img.onload = () => {
      entry.ready = true;
      resolve(img);
      listeners.forEach((l) => l());
    };
    img.onerror = () => {
      cache.delete(src);
      reject(new Error('Could not decode image'));
    };
  });
  img.decoding = 'async';
  img.src = src;
  cache.set(src, entry);
  return entry.promise;
}

/** Returns the decoded image or null (and kicks off loading). */
export function getImage(src: string | null | undefined): HTMLImageElement | null {
  if (!src) return null;
  const entry = cache.get(src);
  if (entry) return entry.ready ? entry.img : null;
  loadImage(src).catch(() => undefined);
  return null;
}

export async function preloadImages(srcs: (string | null | undefined)[]): Promise<void> {
  const unique = [...new Set(srcs.filter((s): s is string => !!s))];
  await Promise.all(unique.map((s) => loadImage(s).catch(() => undefined)));
}
