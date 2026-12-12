export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml', 'image/webp', 'image/bmp', 'image/avif'];
export const IMAGE_ACCEPT_ATTR = ACCEPTED_IMAGE_TYPES.join(',') + ',.svg';
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export function isImageFile(file: File): boolean {
  return ACCEPTED_IMAGE_TYPES.includes(file.type) || /\.(png|jpe?g|gif|svg|webp|bmp|avif)$/i.test(file.name);
}

export function isProjectFile(file: File): boolean {
  return file.type === 'application/json' || /\.json$/i.test(file.name);
}

export function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsText(file);
  });
}

export interface LoadedImage {
  src: string;
  width: number;
  height: number;
}

/** Reads an image file into a data URL and measures its natural size. */
export async function loadImageFile(file: File): Promise<LoadedImage> {
  if (!isImageFile(file)) throw new Error(`"${file.name}" is not a supported image (PNG, JPG, SVG, WebP, GIF).`);
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`"${file.name}" is larger than 25 MB.`);
  const src = await readFileAsDataURL(file);
  const { width, height } = await measureImage(src);
  return { src, width, height };
}

export function measureImage(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // SVGs without intrinsic size report 0 — fall back to a sensible default.
      resolve({ width: img.naturalWidth || 300, height: img.naturalHeight || 300 });
    };
    img.onerror = () => reject(new Error('The image could not be decoded.'));
    img.src = src;
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function safeFilename(name: string, fallback = 'animation'): string {
  const cleaned = name.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-');
  return cleaned || fallback;
}
