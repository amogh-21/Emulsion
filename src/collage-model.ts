/**
 * Instagram collages: formats, layout templates, styles and geometry (port of collage.py). Pure, no DOM.
 *
 * Cells are defined on the unit square and stretched to the format's canvas, so every layout works for every format.
 */

export interface Format { id: string; name: string; size: [number, number] }
export interface Layout { id: string; name: string; cells: Cell[] }
/** x, y, width, height on the unit square. */
export type Cell = [number, number, number, number];
/** left, top, right, bottom in pixels. */
export type Rect = [number, number, number, number];

export interface Style {
  id: string;
  name: string;
  background: [number, number, number];
  gap: number; // between cells, as a fraction of canvas width
  margin: [number, number]; // outer x and y margins, as fractions of canvas width
  radius?: number; // corner radius, as a fraction of the cell's shorter side
  frame?: boolean; // instant-print frame with a deeper bottom edge
  sprockets?: boolean; // 35 mm perforations in the side margins
  spiral?: boolean; // metal notebook rings across the main seam
}

export const PREVIEW_WIDTH = 720;
export const MAX_ZOOM = 3;
const EPS = 1e-6;

/** Python's round(): halves go to the even neighbour, so sizes match the desktop app exactly. */
export function pyRound(v: number): number {
  const f = Math.floor(v), d = v - f;
  if (Math.abs(d - 0.5) > 1e-9) return Math.round(v);
  return f % 2 === 0 ? f : f + 1;
}

// Instagram's recommended upload sizes.
export const FORMATS: Format[] = [
  { id: 'post', name: 'Post', size: [1080, 1080] },
  { id: 'portrait', name: 'Portrait', size: [1080, 1350] },
  { id: 'story', name: 'Story', size: [1080, 1920] },
];

function grid(columns: number, rows: number): Cell[] {
  const cells: Cell[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) cells.push([c / columns, r / rows, 1 / columns, 1 / rows]);
  return cells;
}
const thirds = (f: (i: number) => Cell) => [0, 1, 2].map(f);

export const LAYOUTS: Layout[] = [
  { id: 'single', name: 'Single', cells: grid(1, 1) },
  { id: 'split', name: 'Split', cells: grid(2, 1) },
  { id: 'stack', name: 'Stack', cells: grid(1, 2) },
  { id: 'feature-left', name: 'Left feature', cells: [[0, 0, 0.6, 1], [0.6, 0, 0.4, 0.5], [0.6, 0.5, 0.4, 0.5]] },
  { id: 'feature-top', name: 'Top feature', cells: [[0, 0, 1, 0.6], [0, 0.6, 0.5, 0.4], [0.5, 0.6, 0.5, 0.4]] },
  { id: 'triptych', name: 'Triptych', cells: grid(3, 1) },
  { id: 'rows', name: 'Rows', cells: grid(1, 3) },
  { id: 'grid-4', name: 'Grid 4', cells: grid(2, 2) },
  { id: 'strip', name: 'Strip', cells: [[0, 0, 1, 0.68], ...thirds((i): Cell => [i / 3, 0.68, 1 / 3, 0.32])] },
  { id: 'column', name: 'Column', cells: [[0, 0, 0.64, 1], ...thirds((i): Cell => [0.64, i / 3, 0.36, 1 / 3])] },
  { id: 'mosaic', name: 'Mosaic', cells: [[0, 0, 0.5, 0.58], [0.5, 0, 0.5, 0.58], ...thirds((i): Cell => [i / 3, 0.58, 1 / 3, 0.42])] },
  { id: 'grid-6', name: 'Grid 6', cells: grid(2, 3) },
  { id: 'grid-9', name: 'Grid 9', cells: grid(3, 3) },
];

export const STYLES: Style[] = [
  { id: 'clean', name: 'Clean', background: [255, 255, 255], gap: 0.012, margin: [0.03, 0.03] },
  { id: 'seamless', name: 'Seamless', background: [255, 255, 255], gap: 0, margin: [0, 0] },
  { id: 'rounded', name: 'Rounded', background: [244, 239, 231], gap: 0.02, margin: [0.04, 0.04], radius: 0.06 },
  { id: 'instant', name: 'Instant', background: [226, 222, 215], gap: 0.03, margin: [0.05, 0.05], frame: true },
  { id: 'film', name: 'Film', background: [18, 18, 18], gap: 0.012, margin: [0.085, 0.03], sprockets: true },
  { id: 'midnight', name: 'Midnight', background: [22, 22, 24], gap: 0.012, margin: [0.03, 0.03], radius: 0.025 },
  { id: 'notebook', name: 'Notebook', background: [240, 236, 228], gap: 0.004, margin: [0.03, 0.03], spiral: true },
];

/**
 * Scrolls stitch 2–10 photos into one long strip, one format-sized frame per photo, for a carousel that swipes
 * (horizontal) or a feed that scrolls (vertical). Each frame is laid out like Single, so cutting the strip at the
 * frame edges gives slides that all look alike.
 */
export interface Scroll { id: string; name: string; title: string; axis: 'horizontal' | 'vertical' }
export const SCROLLS: Scroll[] = [
  { id: 'scroll-horizontal', name: 'Scroll ↔', title: 'Horizontal scroll', axis: 'horizontal' },
  { id: 'scroll-vertical', name: 'Scroll ↓', title: 'Vertical scroll', axis: 'vertical' },
];
export const MIN_FRAMES = 2;
export const MAX_FRAMES = 10;
export const clampFrames = (n: number) => Math.min(MAX_FRAMES, Math.max(MIN_FRAMES, Math.round(n) || MIN_FRAMES));

export const getFormat = (id: string) => FORMATS.find((f) => f.id === id)!;
export const getLayout = (id: string) => LAYOUTS.find((l) => l.id === id)!;
export const getScroll = (id: string) => SCROLLS.find((s) => s.id === id) ?? null;
export const layoutName = (c: Collage) => getScroll(c.layout)?.title ?? getLayout(c.layout).name;
export const getStyle = (id: string) => STYLES.find((s) => s.id === id)!;

/** Where a photo sits in its cell: the visible window's position (0–1 on each axis) and zoom. */
export interface Framing { x: number; y: number; zoom: number }
export const DEFAULT_FRAMING: Framing = Object.freeze({ x: 0.5, y: 0.5, zoom: 1 });
export const isDefaultFraming = (f: Framing) => f.x === 0.5 && f.y === 0.5 && f.zoom === 1;

/** Text drawn over the collage, centered at (x, y) as fractions of the canvas. */
export interface Caption {
  text: string;
  x: number;
  y: number;
  font: string; // CSS font family
  size: number; // font size as a fraction of the canvas width
  color: [number, number, number];
}

export interface Collage {
  format: string;
  layout: string;
  style: string;
  spacing: number; // scales the style's gap and margins
  frames: number; // photos in a scroll layout
  slots: number[]; // photo index for each cell
  framing: Framing[]; // one per cell
  captions: Caption[]; // drawn in order, so later captions sit on top
}

export const DEFAULT_COLLAGE: Collage = {
  format: 'portrait', layout: 'grid-4', style: 'clean', spacing: 1, frames: 4, slots: [], framing: [], captions: [],
};

/** How many frames the canvas is made of along a scroll's axis: 1 for other layouts. */
export const frameCount = (c: Collage) => (getScroll(c.layout) ? clampFrames(c.frames) : 1);

/** Cells on the unit square of the whole canvas. */
export function unitCells(c: Collage): Cell[] {
  const scroll = getScroll(c.layout);
  if (!scroll) return getLayout(c.layout).cells;
  const n = frameCount(c);
  return scroll.axis === 'horizontal' ? grid(n, 1) : grid(1, n);
}

export const cellCount = (c: Collage) => unitCells(c).length;

/** The export canvas: the format's size, repeated along a scroll's axis. */
export function canvasSize(c: Collage): [number, number] {
  return stretch(c, getFormat(c.format).size);
}

/** One frame's size, repeated along a scroll's axis. */
function stretch(c: Collage, [w, h]: [number, number]): [number, number] {
  const axis = getScroll(c.layout)?.axis, n = frameCount(c);
  return axis === 'horizontal' ? [w * n, h] : axis === 'vertical' ? [w, h * n] : [w, h];
}

/** The size of one frame of a canvas of this size. */
export function frameSize(c: Collage, [w, h]: [number, number]): [number, number] {
  const axis = getScroll(c.layout)?.axis, n = frameCount(c);
  return axis === 'horizontal' ? [w / n, h] : axis === 'vertical' ? [w, h / n] : [w, h];
}

/** Film sprockets run along a horizontal scroll's top and bottom edges instead of its sides. */
export const sprocketsAlongX = (c: Collage) => !!getStyle(c.style).sprockets && getScroll(c.layout)?.axis === 'horizontal';

/** Give every cell a valid photo and framing, keeping existing choices and preferring photos not used yet. */
export function fitSlots(collage: Collage, photoCount: number): Collage {
  const count = cellCount(collage);
  const slots: (number | null)[] = collage.slots.slice(0, count).map((s) => (s < photoCount ? s : null));
  while (slots.length < count) slots.push(null);
  const framing = slots.map((s, i) => (s !== null && collage.framing[i]) || DEFAULT_FRAMING);
  const unused = [...Array(photoCount).keys()].filter((i) => !slots.includes(i));
  const filled = slots.map((s, i) => (s !== null ? s : unused.length ? unused.shift()! : i % photoCount));
  if (JSON.stringify(filled) === JSON.stringify(collage.slots) && JSON.stringify(framing) === JSON.stringify(collage.framing)) {
    return collage;
  }
  return { ...collage, slots: filled, framing };
}

/** The fraction of the source's width and height that shows in the cell. */
export function cropFraction(src: [number, number], cell: [number, number], zoom: number): [number, number] {
  const scale = Math.max(cell[0] / src[0], cell[1] / src[1]) * zoom;
  return [Math.min(1, cell[0] / scale / src[0]), Math.min(1, cell[1] / scale / src[1])];
}

/** Move the photo by (dx, dy) fractions of the cell, stopping at the photo's edges. */
export function pan(f: Framing, dx: number, dy: number, src: [number, number], cell: [number, number]): Framing {
  const [fw, fh] = cropFraction(src, cell, f.zoom);
  const moved = (p: number, d: number, fr: number) => (fr >= 1 - EPS ? 0.5 : Math.min(1, Math.max(0, p - (d * fr) / (1 - fr))));
  return { ...f, x: moved(f.x, dx, fw), y: moved(f.y, dy, fh) };
}

export const zoomed = (f: Framing, zoom: number): Framing =>
  ({ ...f, zoom: Math.min(MAX_ZOOM, Math.max(1, Math.round(zoom * 100) / 100)) });

export function previewSize(collage: Collage): [number, number] {
  const [w, h] = getFormat(collage.format).size;
  return stretch(collage, [PREVIEW_WIDTH, Math.round((h * PREVIEW_WIDTH) / w)]);
}

/** Each cell's rect in pixels; for framed styles this includes the frame. */
export function cellRects(collage: Collage, size: [number, number]): Rect[] {
  const scroll = getScroll(collage.layout);
  if (!scroll) return layoutRects(collage, size, false);
  // Every frame is a Single collage of its own, so each slide cut from the strip looks the same.
  const [fw, fh] = frameSize(collage, size);
  const [l, t, r, b] = layoutRects({ ...collage, layout: 'single' }, [fw, fh], sprocketsAlongX(collage))[0];
  return [...Array(frameCount(collage)).keys()].map((i): Rect => {
    const [dx, dy] = scroll.axis === 'horizontal' ? [pyRound(i * fw), 0] : [0, pyRound(i * fh)];
    return [l + dx, t + dy, r + dx, b + dy];
  });
}

/** Cell rects of a grid layout; swapped puts the sprocket margin on the top and bottom. */
function layoutRects(collage: Collage, [width, height]: [number, number], swapped: boolean): Rect[] {
  const style = getStyle(collage.style);
  const gap = (style.gap * collage.spacing * width) / 2;
  // Sprockets need their margin whatever the spacing.
  let mx = style.margin[0] * width * (style.sprockets ? 1 : collage.spacing);
  let my = style.margin[1] * width * collage.spacing;
  if (swapped) [mx, my] = [my, style.margin[0] * width];
  const iw = width - 2 * mx, ih = height - 2 * my;
  return getLayout(collage.layout).cells.map(([x, y, w, h]) => [
    pyRound(mx + x * iw + (x > EPS ? gap : 0)),
    pyRound(my + y * ih + (y > EPS ? gap : 0)),
    pyRound(mx + (x + w) * iw - (x + w < 1 - EPS ? gap : 0)),
    pyRound(my + (y + h) * ih - (y + h < 1 - EPS ? gap : 0)),
  ]);
}

/** The photo area inside a cell; framed styles leave a border with a deeper bottom edge. */
export function photoRect(rect: Rect, style: Style): Rect {
  if (!style.frame) return rect;
  const [l, t, r, b] = rect;
  const pad = pyRound(Math.min(r - l, b - t) * 0.05);
  return [l + pad, t + pad, r - pad, b - pad * 3];
}

/** Where the spiral runs: along a seam at position (x if vertical, else y), from start to end in pixels. */
export interface Binding { vertical: boolean; position: number; start: number; end: number }

/** The full-length seam nearest the middle, horizontal first; a single photo is bound along its top edge. */
export function spiralBinding(collage: Collage, size: [number, number]): Binding {
  const cells = unitCells(collage);
  const rects = cellRects(collage, size);
  for (const vertical of [false, true]) {
    const [axis, other] = vertical ? [0, 1] : [1, 0];
    const seams = [...new Set(cells.map((c) => c[axis] + c[axis + 2]).filter((s) => s < 1 - EPS))];
    const full = seams.filter((s) => cells.every((c) => c[axis] + c[axis + 2] <= s + EPS || c[axis] >= s - EPS));
    if (full.length) {
      const seam = full.reduce((a, b) => (Math.abs(b - 0.5) < Math.abs(a - 0.5) ? b : a));
      const before = Math.max(...cells.flatMap((c, i) => (c[axis] + c[axis + 2] <= seam + EPS ? [rects[i][axis + 2]] : [])));
      const after = Math.min(...cells.flatMap((c, i) => (c[axis] >= seam - EPS ? [rects[i][axis]] : [])));
      return {
        vertical, position: pyRound((before + after) / 2),
        start: Math.min(...rects.map((r) => r[other])), end: Math.max(...rects.map((r) => r[other + 2])),
      };
    }
  }
  const [left, top, right] = rects[0];
  const unit = Math.min(...size);
  return { vertical: false, position: pyRound(Math.max(top + 0.04 * unit, 0.075 * unit)), start: left, end: right };
}

const pad2 = (n: number) => String(n).padStart(2, '0');
export const collageFileName = (c: Collage, d: Date) =>
  `emulsion_${getScroll(c.layout) ? 'scroll' : 'collage'}_${c.format}_${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}-${pad2(d.getMinutes())}.jpg`;

/** Each frame of a scroll as a slide for a carousel: name_01.jpg, name_02.jpg, … */
export const slideFileName = (name: string, index: number) => name.replace(/\.jpg$/, `_${pad2(index + 1)}.jpg`);

// -- spiral binding pixels ------------------------------------------------------------------

const METAL = [168, 170, 175];
export const HOLE = [24, 22, 20];
const LIGHT = (() => { const v = [-0.4, -0.5, 0.77], n = Math.hypot(...v); return v.map((x) => x / n); })();
const HALF = (() => { const v = [LIGHT[0], LIGHT[1], LIGHT[2] + 1], n = Math.hypot(...v); return v.map((x) => x / n); })();
const clip01 = (v: number) => Math.min(1, Math.max(0, v));

/** Chrome wire lit from the top left; n runs -1..1 across the wire towards the direction (gx, gy). */
function shadeMetal(gx: number, gy: number, n: number, out: number[]): void {
  const z = Math.sqrt(clip01(1 - n * n));
  const nx = gx * n, ny = gy * n;
  const diffuse = clip01(nx * LIGHT[0] + ny * LIGHT[1] + z * LIGHT[2]);
  const specular = clip01(nx * HALF[0] + ny * HALF[1] + z * HALF[2]) ** 24;
  for (let c = 0; c < 3; c++) out[c] = Math.min(255, Math.max(0, METAL[c] * (0.28 + 0.72 * diffuse) + 230 * specular));
}

export interface SpiralBand { width: number; height: number; holes: Float32Array; metal: Float32Array; alpha: Float32Array }

/** A horizontal binding with the seam across its middle: hole coverage, premultiplied metal and its alpha. */
export function spiralBand(length: number, unit: number): SpiralBand {
  const ringH = 0.13 * unit, ringW = 0.044 * unit, wire = 0.012 * unit;
  const height = Math.ceil(ringH + 0.04 * unit);
  const holes = new Float32Array(height * length), metal = new Float32Array(height * length * 3), alpha = new Float32Array(height * length);
  const ys = Array.from({ length: height }, (_, j) => j + 0.5 - height / 2);
  const rod = wire * 0.8, shade = [0, 0, 0];
  for (let j = 0; j < height; j++) {
    const coverage = clip01(rod / 2 - Math.abs(ys[j]) + 0.5);
    shadeMetal(0, Math.sign(ys[j]), Math.min(1, Math.max(-1, ys[j] / (rod / 2))), shade);
    for (let i = 0; i < length; i++) {
      const p = j * length + i;
      alpha[p] = coverage;
      for (let c = 0; c < 3; c++) metal[p * 3 + c] = shade[c] * coverage;
    }
  }
  const pitch = 0.095 * unit;
  const count = Math.floor(length / pitch);
  // Leave a gap in the middle, like a notebook's hanger notch.
  const middle = count % 2 === 0 ? [count / 2 - 1, count / 2] : [Math.floor(count / 2)];
  const skip = new Set(count >= 7 ? middle : []);
  const first = (length - count * pitch) / 2 + pitch / 2;
  const straight = ringH / 2 - ringW / 2, radius = (ringW - wire) / 2, holeY = ringH / 2 - wire * 1.7;
  for (let k = 0; k < count; k++) {
    if (skip.has(k)) continue;
    const center = first + k * pitch;
    const x0 = Math.max(0, Math.floor(center - ringW)), x1 = Math.min(length, Math.ceil(center + ringW));
    for (let i = x0; i < x1; i++) {
      const px = i + 0.5 - center;
      const back = 1 - 0.35 * clip01(px / radius); // the right strand loops round the back, so it sits in shade
      for (let j = 0; j < height; j++) {
        const y = ys[j];
        const q = y - Math.min(straight, Math.max(-straight, y));
        const distance = Math.hypot(px, q), offset = distance - radius;
        const ring = clip01(wire / 2 - Math.abs(offset) + 0.5);
        const safe = Math.max(distance, 1e-6);
        const p = j * length + i;
        if (ring > 0) {
          shadeMetal(px / safe, q / safe, Math.min(1, Math.max(-1, offset / (wire / 2))), shade);
          for (let c = 0; c < 3; c++) metal[p * 3 + c] = shade[c] * back * ring + metal[p * 3 + c] * (1 - ring);
          alpha[p] = ring + alpha[p] * (1 - ring);
        }
        // Punched holes inside each end of the ring, where the wire passes through the paper.
        const hole = Math.hypot(px / (ringW * 0.3), (Math.abs(y) - holeY) / (wire * 0.65));
        holes[p] = Math.max(holes[p], clip01((1 - hole) * wire * 0.65 + 0.5));
      }
    }
  }
  return { width: length, height, holes, metal, alpha };
}

/** Separable Gaussian blur of a single-channel image, in place. */
export function gaussianBlur(data: Float32Array, width: number, height: number, sigma: number): void {
  if (sigma <= 0) return;
  const r = Math.ceil(sigma * 3), kernel = new Float32Array(r * 2 + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += kernel[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
  kernel.forEach((v, i) => (kernel[i] = v / sum));
  const tmp = new Float32Array(data.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += data[y * width + Math.min(width - 1, Math.max(0, x + k))] * kernel[k + r];
    tmp[y * width + x] = acc;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += tmp[Math.min(height - 1, Math.max(0, y + k)) * width + x] * kernel[k + r];
    data[y * width + x] = acc;
  }
}

/** Composite the spiral binding onto RGBA pixels in place. */
export function drawSpiral(img: Uint8ClampedArray, imgW: number, imgH: number, binding: Binding): void {
  const unit = Math.min(imgW, imgH);
  const band = spiralBand(binding.end - binding.start, unit);
  const across = Math.round(binding.position - band.height / 2);
  // Swapping axes keeps the light on the top left.
  const [w, h] = binding.vertical ? [band.height, band.width] : [band.width, band.height];
  const at = (x: number, y: number) => (binding.vertical ? x * band.width + y : y * band.width + x);
  const [left, top] = binding.vertical ? [across, binding.start] : [binding.start, across];
  const offset = Math.max(1, Math.round(unit * 0.004));
  const shadow = new Float32Array(w * h);
  for (let y = offset; y < h; y++) for (let x = offset; x < w; x++) shadow[y * w + x] = Math.round(band.alpha[at(x - offset, y - offset)] * 255);
  gaussianBlur(shadow, w, h, unit * 0.004);
  for (let y = Math.max(0, -top); y < h && top + y < imgH; y++) {
    for (let x = Math.max(0, -left); x < w && left + x < imgW; x++) {
      const p = at(x, y), i = ((top + y) * imgW + left + x) * 4;
      const hole = band.holes[p] * 0.9, s = 1 - (shadow[y * w + x] / 255) * 0.45, a = band.alpha[p];
      for (let c = 0; c < 3; c++) {
        const v = (img[i + c] * (1 - hole) + HOLE[c] * hole) * s;
        img[i + c] = Math.round(v * (1 - a) + band.metal[p * 3 + c]);
      }
    }
  }
}
