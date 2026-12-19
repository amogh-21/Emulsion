/** Non-destructive geometry: rotation, flip and crop (port of transform.py). Pure math, no DOM. */

export type CropRatio = 'original' | 'free' | '1:1' | '4:3' | '3:4' | '16:9' | '9:16';
export const CROP_RATIOS: [CropRatio, string][] = [
  ['original', 'Original'], ['free', 'Free'], ['9:16', '9:16'], ['3:4', '3:4'],
  ['1:1', '1:1'], ['4:3', '4:3'], ['16:9', '16:9'],
];
export const RATIO_VALUES: Record<string, number> = { '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '16:9': 16 / 9, '9:16': 9 / 16 };

export interface CropRect { x: number; y: number; width: number; height: number }

export interface Transform {
  quarterTurns: 0 | 90 | 180 | 270;
  fineAngle: number;
  flipHorizontal: boolean;
  cropRatio: CropRatio;
  cropScale: number;
  cropOffset: [number, number];
  cropRect: CropRect;
}

export const DEFAULT_TRANSFORM: Transform = Object.freeze({
  quarterTurns: 0, fineAngle: 0, flipHorizontal: false, cropRatio: 'original', cropScale: 1,
  cropOffset: [0.5, 0.5] as [number, number], cropRect: { x: 0, y: 0, width: 1, height: 1 },
});

const jsRound = (v: number) => Math.floor(v + 0.5);
const clampRange = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const clamp01 = (v: number) => clampRange(v, 0, 1);

export function clampFineAngle(angle: number): number {
  const clamped = clampRange(angle, -45, 45);
  return jsRound((Math.abs(clamped) < 0.05 ? 0 : clamped) * 10) / 10;
}

export function normalizeTransform(t: Transform): Transform {
  const x = Math.min(0.99, clamp01(t.cropRect.x));
  const y = Math.min(0.99, clamp01(t.cropRect.y));
  return {
    ...t,
    fineAngle: clampFineAngle(t.fineAngle),
    cropScale: Math.max(1, t.cropScale),
    cropOffset: [clamp01(t.cropOffset[0]), clamp01(t.cropOffset[1])],
    cropRect: {
      x, y,
      width: Math.max(0.01, Math.min(1 - x, t.cropRect.width)),
      height: Math.max(0.01, Math.min(1 - y, t.cropRect.height)),
    },
  };
}

export function isDefaultTransform(t: Transform): boolean {
  return JSON.stringify(t) === JSON.stringify(DEFAULT_TRANSFORM);
}

/** Minimum uniform scale that keeps every output corner covered after rotation. */
export function minimumCoverScale(width: number, height: number, angle: number): number {
  if (width <= 0 || height <= 0) return 1;
  const radians = (Math.abs(clampFineAngle(angle)) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians)), sin = Math.abs(Math.sin(radians));
  return Math.max((width * cos + height * sin) / width, (width * sin + height * cos) / height, 1);
}

export function rotatedSize(width: number, height: number, t: Transform): [number, number] {
  return t.quarterTurns === 90 || t.quarterTurns === 270 ? [height, width] : [width, height];
}

function calculateCropArea(w: number, h: number, ratio: CropRatio): [number, number, number, number] {
  if (ratio === 'free' || ratio === 'original') return [0, 0, w, h];
  const target = RATIO_VALUES[ratio];
  let x, y, cw, ch;
  if (w / h > target) { ch = h; cw = ch * target; x = (w - cw) / 2; y = 0; }
  else { cw = w; ch = cw / target; x = 0; y = (h - ch) / 2; }
  return [jsRound(x), jsRound(y), jsRound(cw), jsRound(ch)];
}

/** Validated crop rectangle [x, y, w, h] in rotated-image pixels. */
export function cropArea(width: number, height: number, t: Transform): [number, number, number, number] {
  if (t.cropRatio === 'original') return [0, 0, width, height];
  let area: [number, number, number, number];
  if (t.cropRatio === 'free') {
    const r = t.cropRect;
    area = [r.x * width, r.y * height, r.width * width, r.height * height];
  } else {
    const [, , w, h] = calculateCropArea(width, height, t.cropRatio);
    const ax = width - w, ay = height - h;
    area = [Math.max(0, Math.min(ax, jsRound(ax * t.cropOffset[0]))), Math.max(0, Math.min(ay, jsRound(ay * t.cropOffset[1]))), w, h];
  }
  const x = clampRange(jsRound(area[0]), 0, width - 1);
  const y = clampRange(jsRound(area[1]), 0, height - 1);
  return [x, y, clampRange(jsRound(area[2]), 1, width - x), clampRange(jsRound(area[3]), 1, height - y)];
}

/** The crop frame as fractions of the (uncropped) rotated image, for the crop overlay. */
export function cropFraction(width: number, height: number, t: Transform): CropRect | null {
  if (t.cropRatio === 'original') return null;
  if (t.cropRatio === 'free') return t.cropRect;
  const target = RATIO_VALUES[t.cropRatio], current = width / height;
  const [fw, fh] = current > target ? [(height * target) / width, 1] : [1, width / target / height];
  return { x: (1 - fw) * t.cropOffset[0], y: (1 - fh) * t.cropOffset[1], width: fw, height: fh };
}
