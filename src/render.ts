/** Canvas rendering of geometry and frames (browser only). */

import { clampFineAngle, cropArea, minimumCoverScale, rotatedSize, type Transform } from './engine/geometry';

export type Source = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

export function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

export function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = c.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser cannot create a 2D canvas this large.');
  return context;
}

/** Quarter turns and flip, then fine rotation/zoom, then the crop: the complete transform from the source. */
export function renderTransform(source: Source, t: Transform): HTMLCanvasElement {
  const [w, h] = rotatedSize(source.width, source.height, t);
  const fine = t.fineAngle !== 0 || t.cropScale !== 1 || t.cropOffset[0] !== 0.5 || t.cropOffset[1] !== 0.5;
  const [cx0, cy0, cw, ch] = cropArea(w, h, t);
  const out = canvas(cw, ch);
  const g = ctx2d(out);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.translate(-cx0, -cy0);
  if (fine) {
    const scale = minimumCoverScale(w, h, t.fineAngle) * Math.max(1, t.cropScale);
    const tx = (0.5 - t.cropOffset[0]) * w * (scale - 1);
    const ty = (0.5 - t.cropOffset[1]) * h * (scale - 1);
    g.translate(w / 2 + tx, h / 2 + ty);
    g.rotate((clampFineAngle(t.fineAngle) * Math.PI) / 180);
    g.scale(scale, scale);
    g.translate(-w / 2, -h / 2);
  }
  // Flip happens after the quarter turn, in rotated space.
  if (t.flipHorizontal) { g.translate(w, 0); g.scale(-1, 1); }
  g.translate(w / 2, h / 2);
  g.rotate((t.quarterTurns * Math.PI) / 180);
  g.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

/** Scale a source down to fit maxSize on its longer side. */
export function fit(source: Source, maxSize: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSize / Math.max(source.width, source.height));
  const out = canvas(source.width * scale, source.height * scale);
  const g = ctx2d(out);
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, out.width, out.height);
  return out;
}

// -- Polaroid frame ------------------------------------------------------------------

const PAPER = 'rgb(247,245,239)';
const INK = 'rgb(38,42,58)';
// An instant print's 79 mm image sits 4.5 mm from the sides, 5.5 mm from the top and 21 mm from the bottom.
const SIDE = 0.057, TOP = 0.07, BOTTOM = 0.266;
const HANDWRITING = '"Bradley Hand", "Noteworthy", "Segoe Print", "Ink Free", "Marker Felt", cursive';

export function frameMargins(width: number, height: number, frame: string | null): [number, number, number, number] {
  if (frame !== 'polaroid') return [0, 0, 0, 0];
  const unit = Math.min(width, height);
  const side = Math.max(1, Math.round(unit * SIDE));
  return [side, Math.max(1, Math.round(unit * TOP)), side, Math.max(1, Math.round(unit * BOTTOM))];
}

export function applyFrame(photo: HTMLCanvasElement, frame: string | null, caption: string): HTMLCanvasElement {
  if (frame !== 'polaroid') return photo;
  const { width, height } = photo;
  const [left, top, right, bottom] = frameMargins(width, height, frame);
  const out = canvas(left + width + right, top + height + bottom);
  const g = ctx2d(out);
  g.fillStyle = PAPER;
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(photo, left, top);
  // The frame overlaps the photo slightly, casting a soft shadow on its top and left edges.
  const depth = Math.max(1, Math.round(Math.min(width, height) * 0.01));
  const topShade = g.createLinearGradient(0, top, 0, top + depth);
  topShade.addColorStop(0, 'rgba(0,0,0,0.2)');
  topShade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = topShade;
  g.fillRect(left, top, width, depth);
  const leftShade = g.createLinearGradient(left, 0, left + depth, 0);
  leftShade.addColorStop(0, 'rgba(0,0,0,0.12)');
  leftShade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = leftShade;
  g.fillRect(left, top, depth, height);

  const text = caption.trim();
  if (text) {
    const boxLeft = left * 2, boxRight = left + width - left, boxTop = top + height, boxBottom = out.height;
    let size = Math.max(1, Math.round((boxBottom - boxTop) * 0.34));
    g.font = `${size}px ${HANDWRITING}`;
    const measured = g.measureText(text).width;
    if (measured > boxRight - boxLeft) {
      size = Math.max(8, Math.floor((size * (boxRight - boxLeft)) / measured));
      g.font = `${size}px ${HANDWRITING}`;
    }
    g.fillStyle = INK;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, (boxLeft + boxRight) / 2, (boxTop + boxBottom) / 2);
  }
  return out;
}
