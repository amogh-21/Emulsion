/**
 * Parametric color looks (the Leica looks), baked into a 3D LUT that runs through the same trilinear lookup as the
 * HaldCLUT films.
 *
 * Colors are changed in Oklab, where lightness, chroma and hue move independently. The tone curve acts on each
 * channel in display values first, as a film's curve does, so colors lose saturation naturally as they near white.
 */

import type { HaldClut } from './haldclut';

/** A tint at a lightness: [Oklab lightness 0..1, hue in degrees, chroma]. Chroma 0.01 is subtle, 0.1 strong. */
export type Tint = [lightness: number, hue: number, chroma: number];

/**
 * Changes to a range of hues, strongest at its center and fading to nothing at its edges. Oklab hues: red 30,
 * skin and orange 60, yellow 110, green 140, cyan 195, blue 265, magenta 330.
 */
export interface HueBand {
  hue: number;
  /** Half-width in degrees. */
  width: number;
  /** Hue rotation in degrees. At most about half the width, or hues inside the band swap order. */
  shift?: number;
  /** Chroma multiplier. */
  chroma?: number;
  /** Lightness offset. */
  lightness?: number;
}

export interface Look {
  /** Tone curve: [input, output] points in display values 0..1, applied to each channel. */
  curve: [number, number][];
  /** Black and white: channel weights in linear light. */
  mono?: [number, number, number];
  /** Chroma multiplier. */
  saturation?: number;
  /** Chroma multiplier by lightness: [lightness, multiplier] stops. */
  saturationByLightness?: [number, number][];
  hues?: HueBand[];
  /** Tint by lightness, between stops: a color cast, split toning, or the toning of a black-and-white look. */
  tint?: Tint[];
}

type Vec3 = [number, number, number];

const RAD = Math.PI / 180;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toDisplay = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function linearToOklab(r: number, g: number, b: number, out: Vec3): void {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

function oklabToLinear(L: number, a: number, b: number, out: Vec3): void {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
}

const inGamut = (v: Vec3) => v[0] >= -1e-7 && v[0] <= 1 + 1e-7 && v[1] >= -1e-7 && v[1] <= 1 + 1e-7
  && v[2] >= -1e-7 && v[2] <= 1 + 1e-7;

/** Chroma past this share of the most sRGB can show at a lightness and hue is compressed into the rest. */
const KNEE = 0.8;

/**
 * Oklab to linear sRGB. Colors near or past the edge of the gamut keep their hue and move toward a gray inside it,
 * eased in smoothly rather than clipped, so gradients of strong colors stay smooth. For near-neutrals that gray has
 * the color's own lightness, so highlights keep their brightness; as chroma grows it moves toward mid-gray, so strong
 * colors trade a little lightness to keep their saturation (Björn Ottosson's adaptive L0, α = 0.05).
 */
function toGamut(L: number, a: number, b: number, out: Vec3): void {
  L = clamp01(L);
  const chroma = Math.hypot(a, b);
  const Ld = L - 0.5, e1 = 0.5 + Math.abs(Ld) + 0.05 * chroma;
  const L0 = 0.5 * (1 + Math.sign(Ld) * (e1 - Math.sqrt(Math.max(0, e1 * e1 - 2 * Math.abs(Ld)))));
  const at = (t: number) => oklabToLinear(L0 + (L - L0) * t, a * t, b * t, out);
  at(1 / KNEE);
  if (inGamut(out)) {
    at(1);
  } else {
    // The boundary along the line from the gray (t = 0, inside) to the color (t = 1).
    let lo = 0, hi = 1 / KNEE;
    for (let i = 0; i < 18; i++) {
      const t = (lo + hi) / 2;
      at(t);
      if (inGamut(out)) lo = t; else hi = t;
    }
    const x = lo > 1e-9 ? 1 / lo : Infinity;
    at(x === Infinity ? 0 : lo * (KNEE + (1 - KNEE) * Math.tanh((x - KNEE) / (1 - KNEE))));
  }
  out[0] = clamp01(out[0]); out[1] = clamp01(out[1]); out[2] = clamp01(out[2]);
}

/** A smooth curve through the points that never overshoots them (monotone cubic, Fritsch–Carlson). */
function monotoneCurve(points: [number, number][]): (x: number) => number {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  const n = p.length, xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  if (n === 1) return () => ys[0];
  const d = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i]));
  const m = xs.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

/** Piecewise-linear interpolation over stops [x, ...values], sorted by x; constant beyond the ends. */
function interpolate(stops: number[][], x: number, out: number[]): void {
  const last = stops.length - 1;
  let i = 0;
  while (i < last && x > stops[i + 1][0]) i++;
  const s0 = stops[i], s1 = stops[Math.min(i + 1, last)];
  const t = s1[0] === s0[0] ? 0 : clamp01((x - s0[0]) / (s1[0] - s0[0]));
  for (let k = 1; k < s0.length; k++) out[k - 1] = s0[k] + (s1[k] - s0[k]) * t;
}

/** Display RGB (0..1) to Oklab. */
export function displayToOklab(r: number, g: number, b: number): Vec3 {
  const out: Vec3 = [0, 0, 0];
  linearToOklab(toLinear(r), toLinear(g), toLinear(b), out);
  return out;
}

/** Oklab to display RGB (0..1), unclipped. */
export function oklabToDisplay(L: number, a: number, b: number): Vec3 {
  const out: Vec3 = [0, 0, 0];
  oklabToLinear(L, a, b, out);
  return [toDisplay(out[0]), toDisplay(out[1]), toDisplay(out[2])];
}

/** The look as a function of display RGB (0..1) to display RGB. */
export function compileLook(look: Look): (r: number, g: number, b: number, out: Vec3) => void {
  const curve = monotoneCurve(look.curve);
  const mono = look.mono;
  const saturation = look.saturation ?? 1;
  const bands = look.hues ?? [];
  const satStops = look.saturationByLightness?.map((s) => [...s]).sort((a, b) => a[0] - b[0]);
  const tints = look.tint?.map(([l, h, c]) => [l, c * Math.cos(h * RAD), c * Math.sin(h * RAD)]).sort((a, b) => a[0] - b[0]);
  const lab: Vec3 = [0, 0, 0], sat = [1], tint = [0, 0];
  return (r, g, b, out) => {
    let L: number, A = 0, B = 0;
    if (mono) {
      const y = mono[0] * toLinear(r) + mono[1] * toLinear(g) + mono[2] * toLinear(b);
      L = Math.cbrt(toLinear(curve(toDisplay(clamp01(y)))));
    } else {
      linearToOklab(toLinear(curve(r)), toLinear(curve(g)), toLinear(curve(b)), lab);
      [L, A, B] = lab;
      let C = Math.hypot(A, B), h = Math.atan2(B, A) / RAD;
      // Near-neutrals have no meaningful hue, so bands fade in with chroma.
      const presence = smoothstep(0.015, 0.05, C);
      for (const band of bands) {
        const d = Math.abs(((h - band.hue + 540) % 360) - 180);
        if (d >= band.width || !presence) continue;
        const w = 0.5 * (1 + Math.cos((Math.PI * d) / band.width)) * presence;
        h += (band.shift ?? 0) * w;
        C *= 1 + ((band.chroma ?? 1) - 1) * w;
        L += (band.lightness ?? 0) * w;
      }
      if (satStops) interpolate(satStops, L, sat);
      C *= saturation * sat[0];
      A = C * Math.cos(h * RAD);
      B = C * Math.sin(h * RAD);
    }
    if (tints) { interpolate(tints, L, tint); A += tint[0]; B += tint[1]; }
    toGamut(L, A, B, out);
    out[0] = toDisplay(out[0]); out[1] = toDisplay(out[1]); out[2] = toDisplay(out[2]);
  };
}

/** Sample the look on a grid × grid × grid lattice, in the HaldCLUT table layout. 33 points per axis, as is usual for 3D LUTs. */
export function bakeLook(look: Look, grid = 33): HaldClut {
  const color = compileLook(look);
  const table = new Float64Array(grid ** 3 * 3);
  const out: Vec3 = [0, 0, 0];
  let p = 0;
  for (let b = 0; b < grid; b++) {
    for (let g = 0; g < grid; g++) {
      for (let r = 0; r < grid; r++) {
        color(r / (grid - 1), g / (grid - 1), b / (grid - 1), out);
        table[p++] = out[0] * 255; table[p++] = out[1] * 255; table[p++] = out[2] * 255;
      }
    }
  }
  return { gridSize: grid, table };
}
