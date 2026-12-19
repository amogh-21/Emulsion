/**
 * HaldCLUT parser and trilinear applicator (port of haldclut.py / haldclut.ts).
 *
 * A level-N HaldCLUT is an N³ × N³ image holding a 3D LUT with N² entries per channel, laid out with R varying
 * fastest, then G, then B.
 */

export interface HaldClut {
  gridSize: number;
  /** RGB triples over flat index b·G² + g·G + r. */
  table: Float64Array;
}

export function parseHaldClut(rgba: ArrayLike<number>, width: number, height: number): HaldClut {
  if (width !== height) throw new Error(`HaldCLUT must be square, got ${width}x${height}`);
  const level = Math.round(Math.cbrt(width));
  if (level ** 3 !== width) throw new Error(`Invalid HaldCLUT dimensions: ${width} is not a perfect cube`);
  const grid = level * level;
  const count = grid ** 3;
  const table = new Float64Array(count * 3);
  for (let p = 0; p < count; p++) {
    table[p * 3] = rgba[p * 4];
    table[p * 3 + 1] = rgba[p * 4 + 1];
    table[p * 3 + 2] = rgba[p * 4 + 2];
  }
  return { gridSize: grid, table };
}

/** Trilinear lookup in the same arithmetic order as the original, for bit-exact output. */
export function applyHaldClut(data: Uint8ClampedArray, lut: HaldClut): void {
  const grid = lut.gridSize, max = grid - 1, t = lut.table;
  const lo = new Int32Array(256), hi = new Int32Array(256), frac = new Float64Array(256);
  for (let v = 0; v < 256; v++) {
    const value = (v / 255) * max;
    lo[v] = Math.trunc(value);
    hi[v] = Math.min(lo[v] + 1, max);
    frac[v] = value - lo[v];
  }
  const gg = grid * grid;
  // Photos repeat colors a lot; cache results per packed color.
  const cache = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = (r << 16) | (g << 8) | b;
    let packed = cache.get(key);
    if (packed === undefined) {
      const r0 = lo[r], r1 = hi[r], fr = frac[r];
      const g0 = lo[g] * grid, g1 = hi[g] * grid, fg = frac[g];
      const b0 = lo[b] * gg, b1 = hi[b] * gg, fb = frac[b];
      packed = 0;
      for (let ch = 0; ch < 3; ch++) {
        const at = (idx: number) => t[idx * 3 + ch];
        const lerpR = (base: number) => { const c0 = at(base + r0); return c0 + (at(base + r1) - c0) * fr; };
        const c00 = lerpR(b0 + g0), c10 = lerpR(b0 + g1), c01 = lerpR(b1 + g0), c11 = lerpR(b1 + g1);
        const c0 = c00 + (c10 - c00) * fg;
        const c1 = c01 + (c11 - c01) * fg;
        const value = c0 + (c1 - c0) * fb;
        const out = value < 0 ? 0 : value > 255 ? 255 : Math.floor(value + 0.5);
        packed |= out << (16 - ch * 8);
      }
      if (cache.size < 1 << 20) cache.set(key, packed);
    }
    data[i] = (packed >> 16) & 255;
    data[i + 1] = (packed >> 8) & 255;
    data[i + 2] = packed & 255;
  }
}
