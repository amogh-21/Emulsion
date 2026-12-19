/** Photo selection limits and decoding (port of media.py). The browser applies EXIF orientation on decode. */

import { DEFAULT_TRANSFORM } from './engine/geometry';
import { fit } from './render';
import type { Photo } from './session';

export const THUMBNAIL_MAX_SIZE = 1600;
export const MAX_FILES = 20;
export const MAX_BYTES_PER_FILE = 25 * 1024 * 1024;
export const MAX_PIXELS_PER_FILE = 64_000_000;
export const MAX_TOTAL_PIXELS = 200_000_000;
const SUPPORTED = /\.(jpe?g|png|webp|gif)$/i;
const SUPPORTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

let counter = 0;
const mp = (px: number) => `${Math.round(px / 100_000) / 10} MP`;

export async function decode(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Validate existing + new photos together; no subset is accepted. Then decode only the new ones. */
export async function loadPhotos(files: { blob: Blob; name: string }[], existing: Photo[] = []): Promise<Photo[]> {
  if (!files.length) throw new Error('No images selected.');
  if (existing.length + files.length > MAX_FILES) throw new Error(`Select no more than ${MAX_FILES} images.`);
  for (const { blob, name } of files) {
    if (!SUPPORTED.test(name) && !SUPPORTED_TYPES.has(blob.type)) {
      throw new Error(`${name} is not a supported JPEG, PNG, WebP, or GIF image.`);
    }
    if (blob.size > MAX_BYTES_PER_FILE) throw new Error(`${name} exceeds the 25 MB file limit.`);
  }
  let total = existing.reduce((n, p) => n + p.sourceSize[0] * p.sourceSize[1], 0);
  const bitmaps: ImageBitmap[] = [];
  try {
    for (const { blob, name } of files) {
      let bitmap: ImageBitmap;
      try { bitmap = await decode(blob); } catch { throw new Error(`${name} could not be decoded.`); }
      bitmaps.push(bitmap);
      const pixels = bitmap.width * bitmap.height;
      if (pixels > MAX_PIXELS_PER_FILE) throw new Error(`${name} is ${mp(pixels)}; the limit is ${mp(MAX_PIXELS_PER_FILE)}.`);
      total += pixels;
    }
    if (total > MAX_TOTAL_PIXELS) throw new Error(`The selected images total ${mp(total)}; the limit is ${mp(MAX_TOTAL_PIXELS)}.`);
    return files.map(({ blob, name }, i) => {
      const id = `img_${Date.now()}_${++counter}`;
      return {
        id, file: blob, fileName: name, sourceSize: [bitmaps[i].width, bitmaps[i].height],
        thumbnail: fit(bitmaps[i], THUMBNAIL_MAX_SIZE), recipe: null, customSettings: {},
        transform: DEFAULT_TRANSFORM, frame: null, frameCaption: '', seed: hash(id) || 1,
      };
    });
  } finally {
    bitmaps.forEach((b) => b.close());
  }
}
