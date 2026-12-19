/**
 * Black mist filter: highlights bloom into a soft glow, fine detail softens a little, and shadows stay deep.
 *
 * The model works in linear light. A share of the light in the highlights is scattered into a two-part halo (a
 * tight core and a wide tail), and taken from where it came from, so even areas keep their brightness and only
 * contrast edges glow. Clipped pixels stand for light sources brighter than white, so they scatter more. Blurs run
 * on a grid sized from the image's shorter side, so a 1600 px preview and a full-resolution export look the same.
 */

import type { MistGrade } from './pipeline';

interface Grade {
  scatter: number; // share of highlight light moved into the halo
  soften: number; // blend towards a slightly blurred image
  spread: number; // halo size multiplier
}

const GRADES: Record<Exclude<MistGrade, 'off'>, Grade> = {
  '1/8': { scatter: 0.1, soften: 0.06, spread: 0.85 },
  '1/4': { scatter: 0.18, soften: 0.1, spread: 1 },
  '1/2': { scatter: 0.28, soften: 0.14, spread: 1.15 },
  '1': { scatter: 0.42, soften: 0.2, spread: 1.3 },
};

/** Largest blur grid on the shorter side; the image is averaged down by a whole factor to fit. */
const GRID = 240;
/** Blur radii (Gaussian sigma) as fractions of the image's shorter side. */
const SOFT_SIGMA = 0.003, CORE_SIGMA = 0.012, TAIL_SIGMA = 0.04;
const CORE_SHARE = 0.6;
/** How much brighter than white a fully clipped pixel is assumed to be. */
const CLIPPED_BOOST = 3;

const TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const ENCODE_STEPS = 16383;
const TO_SRGB = Uint8Array.from({ length: ENCODE_STEPS + 1 }, (_, i) => {
  const v = i / ENCODE_STEPS;
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(c * 255);
});

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
/** Share of a pixel's light that counts as highlight and can scatter, by (299r + 587g + 114b) >> 8. */
const SHARE = Float32Array.from({ length: 997 }, (_, i) => smoothstep(0.55, 1, (i * 256) / 255000));
/** Clipped pixels stand for light sources brighter than white, by their largest channel. */
const BOOST = Float32Array.from({ length: 256 }, (_, i) => 1 + CLIPPED_BOOST * smoothstep(0.985, 1, i / 255));

export function applyBlackMist(data: Uint8ClampedArray, width: number, height: number, grade: MistGrade): void {
  const g = GRADES[grade as Exclude<MistGrade, 'off'>];
  if (!g || !width || !height) return;
  const short = Math.min(width, height);
  const factor = Math.max(1, Math.ceil(short / GRID));
  const gw = Math.ceil(width / factor), gh = Math.ceil(height / factor), cells = gw * gh;
  const cellOfX = Int32Array.from({ length: width }, (_, x) => (x / factor) | 0);

  // Average linear light (for softening) and scattering highlight light (for the halo) into the grid.
  const sr = new Float32Array(cells), sg = new Float32Array(cells), sb = new Float32Array(cells);
  const hr = new Float32Array(cells), hg = new Float32Array(cells), hb = new Float32Array(cells);
  for (let y = 0; y < height; y++) {
    const row = ((y / factor) | 0) * gw;
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      const c = row + cellOfX[x];
      const r = data[i], gr = data[i + 1], b = data[i + 2];
      const lr = TO_LINEAR[r], lg = TO_LINEAR[gr], lb = TO_LINEAR[b];
      sr[c] += lr; sg[c] += lg; sb[c] += lb;
      const share = SHARE[(299 * r + 587 * gr + 114 * b) >> 8];
      if (share) {
        const h = share * BOOST[r > gr ? (r > b ? r : b) : (gr > b ? gr : b)];
        hr[c] += lr * h; hg[c] += lg * h; hb[c] += lb * h;
      }
    }
  }
  for (let cy = 0; cy < gh; cy++) {
    const rows = Math.min(factor, height - cy * factor);
    for (let cx = 0; cx < gw; cx++) {
      const n = 1 / (rows * Math.min(factor, width - cx * factor)), c = cy * gw + cx;
      sr[c] *= n; sg[c] *= n; sb[c] *= n; hr[c] *= n; hg[c] *= n; hb[c] *= n;
    }
  }

  const scale = short / factor; // grid pixels per shorter side
  const soft = [sr, sg, sb], halo = [hr, hg, hb];
  for (let ch = 0; ch < 3; ch++) {
    gaussian(soft[ch], gw, gh, SOFT_SIGMA * scale);
    const core = halo[ch].slice(), tail = halo[ch];
    gaussian(core, gw, gh, CORE_SIGMA * g.spread * scale);
    gaussian(tail, gw, gh, TAIL_SIGMA * g.spread * scale);
    for (let c = 0; c < cells; c++) tail[c] = CORE_SHARE * core[c] + (1 - CORE_SHARE) * tail[c];
  }

  // Interpolate each grid row pair once per image row, then each pixel only blends two neighbours.
  const [x0, x1, fx] = sampling(width, gw, factor), [y0, y1, fy] = sampling(height, gh, factor);
  const rsR = new Float32Array(gw), rsG = new Float32Array(gw), rsB = new Float32Array(gw);
  const rhR = new Float32Array(gw), rhG = new Float32Array(gw), rhB = new Float32Array(gw);
  const { scatter, soften } = g;
  const enc = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : TO_SRGB[(v * ENCODE_STEPS + 0.5) | 0]);
  for (let y = 0; y < height; y++) {
    const a = y0[y] * gw, b = y1[y] * gw, ty = fy[y];
    for (let cx = 0; cx < gw; cx++) {
      const ca = a + cx, cb = b + cx;
      rsR[cx] = sr[ca] + (sr[cb] - sr[ca]) * ty; rsG[cx] = sg[ca] + (sg[cb] - sg[ca]) * ty; rsB[cx] = sb[ca] + (sb[cb] - sb[ca]) * ty;
      rhR[cx] = hr[ca] + (hr[cb] - hr[ca]) * ty; rhG[cx] = hg[ca] + (hg[cb] - hg[ca]) * ty; rhB[cx] = hb[ca] + (hb[cb] - hb[ca]) * ty;
    }
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      const r = data[i], gr = data[i + 1], bl = data[i + 2];
      const share = SHARE[(299 * r + 587 * gr + 114 * bl) >> 8];
      // Scene light (clipped pixels were brighter than white); its highlight share partly scatters into the halo.
      const lift = share ? BOOST[r > gr ? (r > bl ? r : bl) : (gr > bl ? gr : bl)] : 1;
      const keep = lift * (1 - scatter * share) - soften;
      const c0 = x0[x], c1 = x1[x], tx = fx[x];
      const lr = TO_LINEAR[r], lg = TO_LINEAR[gr], lb = TO_LINEAR[bl];
      data[i] = enc(lr * keep + scatter * (rhR[c0] + (rhR[c1] - rhR[c0]) * tx) + soften * (rsR[c0] + (rsR[c1] - rsR[c0]) * tx));
      data[i + 1] = enc(lg * keep + scatter * (rhG[c0] + (rhG[c1] - rhG[c0]) * tx) + soften * (rsG[c0] + (rsG[c1] - rsG[c0]) * tx));
      data[i + 2] = enc(lb * keep + scatter * (rhB[c0] + (rhB[c1] - rhB[c0]) * tx) + soften * (rsB[c0] + (rsB[c1] - rsB[c0]) * tx));
    }
  }
}

/** For each pixel along an axis: the two grid cells to blend and the blend fraction. */
function sampling(length: number, cells: number, factor: number): [Int32Array, Int32Array, Float32Array] {
  const lo = new Int32Array(length), hi = new Int32Array(length), frac = new Float32Array(length);
  for (let p = 0; p < length; p++) {
    const g = Math.min(cells - 1, Math.max(0, (p + 0.5) / factor - 0.5));
    lo[p] = Math.floor(g);
    hi[p] = Math.min(lo[p] + 1, cells - 1);
    frac[p] = g - lo[p];
  }
  return [lo, hi, frac];
}

// -- Gaussian blur from three box blurs (edges extend outwards) ---------------------------------

function boxSizes(sigma: number): number[] {
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let lower = Math.floor(ideal);
  if (lower % 2 === 0) lower--;
  const m = Math.round((12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4));
  return [0, 1, 2].map((i) => (i < m ? lower : lower + 2));
}

export function gaussian(plane: Float32Array, width: number, height: number, sigma: number): void {
  if (sigma < 0.3) return;
  const tmp = new Float32Array(plane.length);
  const line = new Float32Array(Math.max(width, height));
  const out = new Float32Array(Math.max(width, height));
  for (const size of boxSizes(sigma)) {
    const r = (size - 1) / 2;
    if (r < 1) continue;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) line[x] = plane[y * width + x];
      box(line, out, width, r);
      for (let x = 0; x < width; x++) tmp[y * width + x] = out[x];
    }
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) line[y] = tmp[y * width + x];
      box(line, out, height, r);
      for (let y = 0; y < height; y++) plane[y * width + x] = out[y];
    }
  }
}

/** Running-sum box blur of one line, extending its end values outwards. */
function box(src: Float32Array, dst: Float32Array, n: number, r: number): void {
  const norm = 1 / (2 * r + 1), last = n - 1;
  const at = (k: number) => src[k < 0 ? 0 : k > last ? last : k];
  let sum = 0;
  for (let k = -r; k <= r; k++) sum += at(k);
  // Only the ends need clamping; the middle reads straight from the line.
  const safeStart = Math.min(n, r + 1), safeEnd = Math.max(safeStart, n - r - 1);
  let x = 0;
  for (; x < safeStart; x++) { dst[x] = sum * norm; sum += at(x + r + 1) - at(x - r); }
  for (; x < safeEnd; x++) { dst[x] = sum * norm; sum += src[x + r + 1] - src[x - r]; }
  for (; x < n; x++) { dst[x] = sum * norm; sum += at(x + r + 1) - at(x - r); }
}
