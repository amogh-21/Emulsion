/** Black mist: halos around highlights, even areas unchanged, and the same look at any resolution. */

import { describe, expect, it } from 'vitest';
import { applyBlackMist } from '../src/engine/mist';
import { processPixels, type MistGrade } from '../src/engine/pipeline';

function image(w: number, h: number, paint: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = paint(x, y);
    data.set([r, g, b, 255], (y * w + x) * 4);
  }
  return data;
}

const at = (data: Uint8ClampedArray, w: number, x: number, y: number) => data[(y * w + x) * 4 + 1];
const square = (x: number, y: number): [number, number, number] =>
  (x >= 90 && x < 110 && y >= 90 && y < 110 ? [255, 255, 255] : [0, 0, 0]);

describe('black mist', () => {
  it('leaves even areas alone, from shadows to bright unclipped highlights', () => {
    for (const level of [0, 40, 128, 200, 250]) {
      const data = image(64, 48, () => [level, level, level]);
      applyBlackMist(data, 64, 48, '1');
      for (let i = 0; i < data.length; i += 4) expect(Math.abs(data[i] - level)).toBeLessThanOrEqual(1);
    }
  });

  it('spreads a halo around a light and keeps the light itself white', () => {
    const plain = image(200, 200, square);
    const misted = new Uint8ClampedArray(plain);
    applyBlackMist(misted, 200, 200, '1/4');
    expect(at(misted, 200, 100, 100)).toBe(255);
    expect(at(misted, 200, 115, 100)).toBeGreaterThan(20); // 5 px outside the light
    expect(at(misted, 200, 5, 5)).toBeLessThan(3); // far corner stays black
  });

  it('glows more at stronger grades', () => {
    const grades: MistGrade[] = ['1/8', '1/4', '1/2', '1'];
    const halo = grades.map((grade) => {
      const data = image(200, 200, square);
      applyBlackMist(data, 200, 200, grade);
      return at(data, 200, 125, 100);
    });
    for (let i = 1; i < halo.length; i++) expect(halo[i]).toBeGreaterThan(halo[i - 1]);
  });

  it('looks the same on a preview and on the full-resolution photo', () => {
    const scene = (s: number) => (x: number, y: number): [number, number, number] => {
      const lamp = Math.hypot(x - 300 * s, y - 200 * s) < 25 * s || Math.hypot(x - 820 * s, y - 520 * s) < 12 * s;
      const sky = y < 260 * s ? 170 + (y / s) * 0.3 : 30 + ((x / s) % 200) * 0.2;
      return lamp ? [255, 250, 235] : [sky * 0.9, sky, sky * 1.1];
    };
    const [fw, fh] = [1200, 800];
    const full = image(fw, fh, scene(1));
    applyBlackMist(full, fw, fh, '1/2');
    const small = image(fw / 2, fh / 2, scene(0.5));
    applyBlackMist(small, fw / 2, fh / 2, '1/2');
    // Compare the full render, averaged down, with the small render.
    let total = 0, n = 0;
    for (let y = 2; y < fh / 2 - 2; y++) for (let x = 2; x < fw / 2 - 2; x++) {
      const down = (at(full, fw, 2 * x, 2 * y) + at(full, fw, 2 * x + 1, 2 * y) + at(full, fw, 2 * x, 2 * y + 1) + at(full, fw, 2 * x + 1, 2 * y + 1)) / 4;
      total += Math.abs(down - at(small, fw / 2, x, y));
      n++;
    }
    expect(total / n).toBeLessThan(1.5);
  });

  it('does nothing when off', () => {
    const data = image(50, 40, (x, y) => [x * 5, y * 6, 128]);
    const before = new Uint8ClampedArray(data);
    processPixels(data, 50, 40, { simulation: { id: 'original', name: 'Original' }, settings: { blackMist: 'off' }, lut: null });
    expect(data).toEqual(before);
  });
});
