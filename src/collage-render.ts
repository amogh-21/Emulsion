/** Collage rendering on canvas (port of collage.py's rendering half). Browser only. */

import {
  canvasSize, cellCount, cellRects, cropFraction, drawSpiral, fitSlots, frameSize, getStyle, photoRect,
  spiralBinding, sprocketsAlongX, type Caption, type Collage, type Framing, type Rect,
} from './collage-model';
import { processingProfile } from './presets';
import { processor } from './processor';
import { canvas, ctx2d } from './render';
import type { Photo } from './session';

const rgb = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;

/** Crop the framed window at the aspect ratio of the cell, then draw it at the cell's size. */
function cover(src: HTMLCanvasElement, w: number, h: number, f: Framing): HTMLCanvasElement {
  const [fw, fh] = cropFraction([src.width, src.height], [w, h], f.zoom);
  const cw = Math.max(1, Math.round(src.width * fw)), ch = Math.max(1, Math.round(src.height * fh));
  const left = Math.round((src.width - cw) * f.x), top = Math.round((src.height - ch) * f.y);
  const out = canvas(w, h), g = ctx2d(out);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, left, top, cw, ch, 0, 0, w, h);
  return out;
}

function drawFrames(g: CanvasRenderingContext2D, rects: Rect[], width: number): void {
  const offset = Math.max(1, Math.round(width * 0.004));
  g.save();
  // Shadow only: draw far off-canvas and cast the shadow back into place.
  g.shadowColor = `rgba(0,0,0,${90 / 255})`;
  g.shadowBlur = width * 0.006 * 2;
  g.shadowOffsetX = 100000;
  g.shadowOffsetY = offset;
  g.fillStyle = '#000';
  for (const [l, t, r, b] of rects) g.fillRect(l - 100000, t, r - l, b - t);
  g.restore();
  g.fillStyle = 'rgb(252,251,248)';
  for (const [l, t, r, b] of rects) g.fillRect(l, t, r - l, b - t);
}

/** Perforations in both side margins, or along the top and bottom margins when alongX. */
function drawSprockets(g: CanvasRenderingContext2D, width: number, height: number, margin: number, alongX = false): void {
  const [length, across] = alongX ? [width, height] : [height, width];
  const holeW = margin * 0.42, holeH = holeW * 0.7, step = holeH * 2.1;
  const count = Math.floor(length / step);
  const start = (length - count * step) / 2 + (step - holeH) / 2;
  g.fillStyle = 'rgb(236,232,222)';
  for (let i = 0; i < count; i++) {
    const at = start + i * step;
    for (const center of [margin / 2, across - margin / 2]) {
      g.beginPath();
      if (alongX) g.roundRect(at, center - holeW / 2, holeH, holeW, holeH * 0.25);
      else g.roundRect(center - holeW / 2, at, holeW, holeH, holeH * 0.25);
      g.fill();
    }
  }
}

/** A photo's pixels with its committed geometry applied. */
export type SourceOf = (photo: Photo) => Promise<HTMLCanvasElement>;

/**
 * Compose the collage at size, without captions. Each cell is colored with its photo's film at cell resolution, so
 * the preview and export match. With a lane, a newer render supersedes this one and it resolves to null.
 */
export async function renderCollage(collage: Collage, photos: Photo[], size: [number, number], source: SourceOf,
  lane?: string): Promise<HTMLCanvasElement | null> {
  collage = fitSlots(collage, photos.length);
  const style = getStyle(collage.style);
  const [width, height] = size;
  const out = canvas(width, height), g = ctx2d(out);
  g.fillStyle = rgb(style.background);
  g.fillRect(0, 0, width, height);
  if (style.sprockets) drawSprockets(g, width, height, style.margin[0] * frameSize(collage, size)[0], sprocketsAlongX(collage));
  const rects = cellRects(collage, size);
  if (style.frame) drawFrames(g, rects, width);

  const tiles = await Promise.all(rects.map(async (rect, i) => {
    const [l, t, r, b] = photoRect(rect, style);
    if (r - l < 1 || b - t < 1) return null;
    const photo = photos[collage.slots[i]];
    const tile = cover(await source(photo), r - l, b - t, collage.framing[i]);
    const profile = processingProfile(photo.recipe, photo.customSettings);
    if (!profile) return { tile, l, t };
    const colored = await processor.process(tile, profile, photo.customSettings, photo.seed, lane && `${lane}-${i}`);
    return colored ? { tile: colored, l, t } : 'superseded';
  }));
  if (tiles.includes('superseded')) return null;

  for (const item of tiles) {
    if (!item || item === 'superseded') continue;
    const { tile, l, t } = item;
    if (style.radius) {
      g.save();
      g.beginPath();
      g.roundRect(l, t, tile.width, tile.height, style.radius * Math.min(tile.width, tile.height));
      g.clip();
      g.drawImage(tile, l, t);
      g.restore();
    } else {
      g.drawImage(tile, l, t);
    }
  }
  if (style.spiral) {
    const image = g.getImageData(0, 0, width, height);
    drawSpiral(image.data, width, height, spiralBinding(collage, size));
    g.putImageData(image, 0, 0);
  }
  return out;
}

// -- captions ------------------------------------------------------------------------------

/** Captions are sized against unit: the width of one frame, which is the whole canvas except in scrolls. */
const fontSpec = (c: Caption, unit: number) => `${Math.max(1, Math.round(c.size * unit))}px ${c.font || 'sans-serif'}`;

/** The caption's ink bounds [left, top, right, bottom] in pixels at size, centered on (x, y). */
export function captionBounds(c: Caption, [width, height]: [number, number], unit = width): Rect {
  const g = ctx2d(canvas(1, 1));
  g.font = fontSpec(c, unit);
  const m = g.measureText(c.text || ' ');
  const inkW = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  const cx = c.x * width, cy = c.y * height;
  return [cx - inkW / 2, cy - inkH / 2, cx + inkW / 2, cy + inkH / 2];
}

export function drawCaptions(target: HTMLCanvasElement, captions: Caption[], unit = target.width): void {
  const g = ctx2d(target), { width, height } = target;
  for (const c of captions) {
    g.font = fontSpec(c, unit);
    g.fillStyle = rgb(c.color);
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    const m = g.measureText(c.text);
    const inkW = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    // Center the ink, not the advance box, like the desktop app.
    g.fillText(c.text, c.x * width - inkW / 2 + m.actualBoundingBoxLeft, c.y * height - inkH / 2 + m.actualBoundingBoxAscent);
  }
}

// -- fonts -----------------------------------------------------------------------------------

/** Faces that suit captions, listed first where installed (same list as the desktop app). */
const SUGGESTED = [
  'Bradley Hand', 'Noteworthy', 'Marker Felt', 'Snell Roundhand', 'Chalkboard SE', 'American Typewriter',
  'Helvetica Neue', 'Futura', 'Avenir Next', 'Georgia', 'Didot', 'Courier New', 'Segoe Print', 'Segoe Script',
  'Ink Free', 'Segoe UI', 'Arial', 'DejaVu Sans', 'DejaVu Serif',
];
const GENERIC: [string, string][] = [['sans-serif', 'Sans serif'], ['serif', 'Serif'], ['monospace', 'Monospace'], ['cursive', 'Handwriting']];

/** A font is installed if text in it measures differently from every generic fallback. */
function installed(family: string): boolean {
  const g = ctx2d(canvas(1, 1)), sample = 'mmmmmmmmmmlli WQ@#0123';
  return ['monospace', 'serif', 'sans-serif'].some((fallback) => {
    g.font = `72px ${fallback}`;
    const base = g.measureText(sample).width;
    g.font = `72px "${family}", ${fallback}`;
    return g.measureText(sample).width !== base;
  });
}

let fontList: { value: string; label: string }[] | null = null;

/** Installed suggestions (as CSS families), then generic families. Browsers can't list every installed font. */
export function captionFonts(): { value: string; label: string }[] {
  fontList ??= [
    ...SUGGESTED.filter(installed).map((f) => ({ value: `"${f}"`, label: f })),
    ...GENERIC.map(([value, label]) => ({ value, label })),
  ];
  return fontList;
}

export const defaultCaptionFont = () => captionFonts()[0].value;

// -- layout icons ----------------------------------------------------------------------------

/** A schematic of the collage in its style's colors, centered in a square icon. */
export function layoutIcon(collage: Collage, iconSize: number): HTMLCanvasElement {
  collage = { ...collage, frames: 3 }; // a scroll's icon shows three frames, whatever the count
  const [fw, fh] = canvasSize(collage);
  const scale = iconSize / Math.max(fw, fh);
  const size: [number, number] = [Math.round(fw * scale), Math.round(fh * scale)];
  const style = getStyle(collage.style);
  const light = style.background.reduce((a, b) => a + b, 0) > 384;
  const out = canvas(iconSize, iconSize), g = ctx2d(out);
  g.translate((iconSize - size[0]) / 2, (iconSize - size[1]) / 2);
  g.fillStyle = rgb(style.background);
  g.beginPath(); g.roundRect(0, 0, size[0], size[1], iconSize / 32); g.fill();
  // At icon size, exaggerate the gap so the cells stay distinguishable.
  const iconCollage = { ...collage, spacing: Math.max(collage.spacing, 1) * (style.gap ? 2.5 : 1) };
  for (const rect of cellRects(iconCollage, size)) {
    if (style.frame) { g.fillStyle = 'rgb(252,251,248)'; g.fillRect(rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]); }
    const [l, t, r, b] = photoRect(rect, style);
    g.fillStyle = light ? 'rgb(150,152,160)' : 'rgb(96,98,106)';
    g.beginPath(); g.roundRect(l, t, r - l, b - t, (style.radius ?? 0) * Math.min(r - l, b - t)); g.fill();
  }
  if (style.spiral) {
    const seam = spiralBinding(iconCollage, size), reach = Math.min(...size) * 0.07, count = 4;
    g.strokeStyle = 'rgb(214,216,222)'; g.lineWidth = iconSize / 42; g.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const along = seam.start + ((i + 0.5) * (seam.end - seam.start)) / count;
      g.beginPath();
      if (seam.vertical) { g.moveTo(seam.position - reach, along); g.lineTo(seam.position + reach, along); }
      else { g.moveTo(along, seam.position - reach); g.lineTo(along, seam.position + reach); }
      g.stroke();
    }
  }
  return out;
}

export const layoutCount = (c: Collage) => cellCount(c);
