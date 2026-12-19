/**
 * Color pipeline, a port of emulsion/engine (itself a port of Photochrome's cpu.ts).
 *
 * Every stage works in place on RGBA pixels (alpha is left untouched). Pure: no DOM, so it runs in a worker
 * and in Node for the parity tests.
 */

import { applyHaldClut, type HaldClut } from './haldclut';
import type { Look } from './look';
import { applyBlackMist } from './mist';

export type Strength = 'off' | 'weak' | 'strong';
/** Black mist filter grades, as sold for lenses: 1/8 is subtle, 1 is strong. */
export type MistGrade = 'off' | '1/8' | '1/4' | '1/2' | '1';
export const MIST_GRADES: MistGrade[] = ['off', '1/8', '1/4', '1/2', '1'];

export interface Settings {
  blackMist?: MistGrade;
  dynamicRange?: 'DR100' | 'DR200' | 'DR400';
  highlight?: number;
  shadow?: number;
  color?: number;
  sharpness?: number;
  clarity?: number;
  wbShiftRed?: number;
  wbShiftBlue?: number;
  grainEffect?: Strength;
  grainSize?: 'small' | 'large';
  colorChromeEffect?: Strength;
  colorChromeFXBlue?: Strength;
  whiteBalance?: string | null;
  whiteBalanceKelvin?: number | null;
}

export interface Simulation {
  id: string;
  name: string;
  lutImage?: string;
  curve?: { points: [number, number][] };
  colorBalance?: { shadows: Rgb; highlights: Rgb };
  saturation?: number;
  /** A parametric look, baked into the LUT by the caller (see look.ts). */
  look?: Look;
}

interface Rgb { r: number; g: number; b: number }

export interface Plan {
  simulation: Simulation;
  settings: Settings;
  lut: HaldClut | null;
  /** Seed for grain, so a photo's grain stays put between previews. */
  seed?: number;
}

type Pixels = Uint8ClampedArray;

/** Math.round then clamp to 0..255, as the original's clamp(). */
const clamp = (v: number) => (v <= -0.5 ? 0 : v >= 254.5 ? 255 : Math.floor(v + 0.5));
const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

export function processPixels(data: Pixels, width: number, height: number, plan: Plan): void {
  const { simulation, settings: s, lut } = plan;
  // A mist filter sits in front of the lens, so it acts on the scene before the camera's processing.
  if (s.blackMist && s.blackMist !== 'off') applyBlackMist(data, width, height, s.blackMist);
  applyPreprocess(data, s);
  if (lut) {
    applyHaldClut(data, lut);
  } else {
    if (simulation.curve) applyCurve(data, createCurveLut(simulation.curve.points));
    if (simulation.colorBalance) applyColorBalance(data, simulation.colorBalance);
    if (simulation.saturation != null) applySaturation(data, simulation.saturation);
  }
  if (s.highlight != null || s.shadow != null) applyTone(data, s.highlight || 0, s.shadow || 0);
  if (s.color != null) applySaturation(data, s.color / 10);
  if (s.wbShiftRed != null || s.wbShiftBlue != null) applyWbShift(data, s.wbShiftRed || 0, s.wbShiftBlue || 0);
  if (s.colorChromeEffect && s.colorChromeEffect !== 'off') applyColorChrome(data, s.colorChromeEffect);
  if (s.colorChromeFXBlue && s.colorChromeFXBlue !== 'off') applyColorChromeFxBlue(data, s.colorChromeFXBlue);
  if (s.clarity) applyClarity(data, s.clarity);
  if (s.sharpness) applySharpness(data, width, height, s.sharpness);
  if (s.grainEffect && s.grainEffect !== 'off') {
    const strength = s.grainEffect === 'weak' ? 0.3 : 0.6;
    applyGrain(data, width, height, strength, s.grainSize === 'large' ? 2 : 1, plan.seed ?? 1);
  }
}

// -- preprocess -----------------------------------------------------------------

const WB_PRESET_SHIFTS: Record<string, [number, number]> = {
  auto: [0, 0], daylight: [0, 0], shade: [3, -3], cloudy: [1, -1], tungsten: [-6, 5], fluorescent: [-3, 2],
};

function applyPreprocess(data: Pixels, s: Settings): void {
  if (s.dynamicRange && s.dynamicRange !== 'DR100') applyDynamicRange(data, s.dynamicRange);
  if (s.whiteBalance && s.whiteBalance !== 'auto') {
    const shift = WB_PRESET_SHIFTS[s.whiteBalance];
    if (shift && (shift[0] || shift[1])) applyWbShift(data, shift[0], shift[1]);
  }
  if (s.whiteBalanceKelvin != null) applyKelvin(data, s.whiteBalanceKelvin);
}

function applyDynamicRange(data: Pixels, dr: string): void {
  const lift = dr === 'DR200' ? 15 : 30;
  const compress = dr === 'DR200' ? 0.06 : 0.12;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const n = lum(r, g, b) / 255;
    const delta = lift * (1 - n) ** 2 + -compress * 255 * n ** 2;
    data[i] = clamp(r + delta); data[i + 1] = clamp(g + delta); data[i + 2] = clamp(b + delta);
  }
}

function kelvinMultipliers(kelvin: number): [number, number] {
  const temp = Math.max(1000, Math.min(40000, kelvin)) / 100;
  let r: number, g: number, b: number;
  if (temp <= 66) r = 255;
  else r = Math.max(0, Math.min(255, 329.698727446 * Math.pow(temp - 60, -0.1332047592)));
  if (temp <= 66) g = 99.4708025861 * Math.log(temp) - 161.1195681661;
  else g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
  g = Math.max(0, Math.min(255, g));
  if (temp >= 66) b = 255;
  else if (temp <= 19) b = 0;
  else b = Math.max(0, Math.min(255, 138.5177312231 * Math.log(temp - 10) - 305.0447927307));
  const gn = g === 0 ? 1 : g;
  return [r / gn, b / gn];
}

const DAYLIGHT = kelvinMultipliers(5500);

function applyKelvin(data: Pixels, kelvin: number): void {
  const [r, b] = kelvinMultipliers(kelvin);
  const rs = r / DAYLIGHT[0], bs = b / DAYLIGHT[1];
  // Direct Uint8ClampedArray stores: clamp, then round half to even, as the original.
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i] * rs;
    data[i + 2] = data[i + 2] * bs;
  }
}

// -- base film --------------------------------------------------------------------

export function createCurveLut(rawPoints: [number, number][]): Uint8Array {
  const points = [...rawPoints].sort((a, b) => a[0] - b[0]);
  const lut = new Uint8Array(256);
  const last = points.length - 1;
  for (let x = 0; x < 256; x++) {
    let y: number;
    if (x <= points[0][0]) y = points[0][1];
    else if (x >= points[last][0]) y = points[last][1];
    else {
      let i = 0;
      while (i < points.length - 2 && x > points[i + 1][0]) i++;
      const [x1, y1] = points[i], [x2, y2] = points[i + 1];
      y = y1 + (y2 - y1) * ((x - x1) / (x2 - x1));
    }
    lut[x] = clamp(y);
  }
  return lut;
}

function applyCurve(data: Pixels, lut: Uint8Array): void {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]]; data[i + 1] = lut[data[i + 1]]; data[i + 2] = lut[data[i + 2]];
  }
}

function applyColorBalance(data: Pixels, { shadows: s, highlights: h }: { shadows: Rgb; highlights: Rgb }): void {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const hw = lum(r, g, b) / 255, sw = 1 - hw;
    data[i] = clamp(r + s.r * sw + h.r * hw);
    data[i + 1] = clamp(g + s.g * sw + h.g * hw);
    data[i + 2] = clamp(b + s.b * sw + h.b * hw);
  }
}

function applySaturation(data: Pixels, factor: number): void {
  const m = 1 + factor;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const gray = lum(r, g, b);
    data[i] = clamp(gray + (r - gray) * m);
    data[i + 1] = clamp(gray + (g - gray) * m);
    data[i + 2] = clamp(gray + (b - gray) * m);
  }
}

// -- recipe settings ----------------------------------------------------------------

function applyTone(data: Pixels, highlight: number, shadow: number): void {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const n = lum(r, g, b) / 255;
    const delta = shadow * (1 - n) ** 2 * 8 + highlight * n ** 2 * 8;
    data[i] = clamp(r + delta); data[i + 1] = clamp(g + delta); data[i + 2] = clamp(b + delta);
  }
}

function applyWbShift(data: Pixels, red: number, blue: number): void {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = clamp(data[i] + red * 2.5);
    data[i + 2] = clamp(data[i + 2] + blue * 2.5);
  }
}

function applyColorChrome(data: Pixels, strength: Strength): void {
  const factor = strength === 'weak' ? 0.12 : 0.25;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (chroma <= 15) continue;
    const gray = lum(r, g, b);
    const boost = 1 + factor * (chroma / 255) * (1 - Math.sqrt(gray / 255) * 0.5);
    data[i] = clamp(gray + (r - gray) * boost);
    data[i + 1] = clamp(gray + (g - gray) * boost);
    data[i + 2] = clamp(gray + (b - gray) * boost);
  }
}

function applyColorChromeFxBlue(data: Pixels, strength: Strength): void {
  const sat = strength === 'weak' ? 1.08 : 1.15;
  const deepen = strength === 'weak' ? 0.03 : 0.06;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (!(b / (Math.max(r, g) + 1) > 1.1 && b > 50)) continue;
    const gray = lum(r, g, b);
    const br = clamp(gray + (r - gray) * sat), bg = clamp(gray + (g - gray) * sat);
    data[i] = clamp(br - br * deepen);
    data[i + 1] = clamp(bg - bg * deepen * 0.5);
    data[i + 2] = clamp(gray + (b - gray) * sat);
  }
}

function applyClarity(data: Pixels, amount: number): void {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const l = lum(r, g, b);
    const delta = (l - 128) * (amount * 0.08 * (1 - Math.abs(l - 128) / 128));
    data[i] = clamp(r + delta); data[i + 1] = clamp(g + delta); data[i + 2] = clamp(b + delta);
  }
}

/** Unsharp mask on luminance with an in-bounds 3×3 mean, as the original. */
function applySharpness(data: Pixels, width: number, height: number, amount: number): void {
  const n = width * height;
  const l = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) l[p] = lum(data[i], data[i + 1], data[i + 2]);
  const k = amount * 0.5;
  const blurred = new Float32Array(1);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1), y1 = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 1), x1 = Math.min(width - 1, x + 1);
      let total = 0;
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) total += l[yy * width + xx];
      blurred[0] = total / ((y1 - y0 + 1) * (x1 - x0 + 1));
      const p = y * width + x, i = p * 4;
      const sharpen = (l[p] - blurred[0]) * k;
      data[i] = clamp(data[i] + sharpen);
      data[i + 1] = clamp(data[i + 1] + sharpen);
      data[i + 2] = clamp(data[i + 2] + sharpen);
    }
  }
}

/** Small, fast seeded PRNG (mulberry32) so grain is stable for a photo instead of flickering. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function applyGrain(data: Pixels, width: number, height: number, strength: number, size: number, seed: number): void {
  const intensity = strength * 30 * 2;
  const rand = random(seed);
  const addNoise = (i: number, noise: number) => {
    data[i] = clamp(data[i] + noise); data[i + 1] = clamp(data[i + 1] + noise); data[i + 2] = clamp(data[i + 2] + noise);
  };
  if (size <= 1) {
    for (let i = 0; i < data.length; i += 4) addNoise(i, (rand() - 0.5) * intensity);
    return;
  }
  // Large grain: a low-resolution noise map, bilinearly upscaled.
  const nw = Math.max(1, Math.ceil(width / size)), nh = Math.max(1, Math.ceil(height / size));
  const map = new Float32Array(nw * nh);
  for (let j = 0; j < map.length; j++) map[j] = (rand() - 0.5) * intensity;
  for (let y = 0; y < height; y++) {
    const ny = y / size, y0 = Math.floor(ny), y1 = Math.min(y0 + 1, nh - 1), fy = ny - y0;
    for (let x = 0; x < width; x++) {
      const nx = x / size, x0 = Math.floor(nx), x1 = Math.min(x0 + 1, nw - 1), fx = nx - x0;
      const noise = map[y0 * nw + x0] * (1 - fx) * (1 - fy) + map[y0 * nw + x1] * fx * (1 - fy)
        + map[y1 * nw + x0] * (1 - fx) * fy + map[y1 * nw + x1] * fx * fy;
      addNoise((y * width + x) * 4, noise);
    }
  }
}
