/** The Leica looks: how they are listed, how faithfully they bake into a LUT, and what each kind must keep. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRANSFORM } from '../src/engine/geometry';
import { applyHaldClut } from '../src/engine/haldclut';
import { bakeLook, compileLook, displayToOklab, oklabToDisplay } from '../src/engine/look';
import { processPixels } from '../src/engine/pipeline';
import { LEICA_LOOKS } from '../src/leica';
import {
  BASE_FILMS, FILM_GROUPS, LUT_URLS, SIMULATIONS, filmLabel, filmName, profileName, recipesForFilm,
} from '../src/presets';
import { EditorSession, type Photo } from '../src/session';

type Vec3 = [number, number, number];

function randomColors(n: number, seed = 7): Uint8ClampedArray {
  const px = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < px.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    px[i] = i % 4 === 3 ? 255 : seed >>> 24;
  }
  return px;
}

const luminance = ([r, g, b]: Vec3) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The film tests' input: a smooth gradient through fully saturated colors, the hardest case for a look. */
const gradient = PNG.sync.read(readFileSync(join(__dirname, 'fixtures', 'gradient.png')));

/** The largest difference between neighboring pixels, in any channel. */
function largestStep(data: ArrayLike<number>, width: number, height: number): number {
  let max = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (const n of [x + 1 < width ? 4 : 0, y + 1 < height ? width * 4 : 0]) {
        if (!n) continue;
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(data[i + c] - data[i + n + c]));
      }
    }
  }
  return max;
}

describe('the Leica looks as films', () => {
  it('form their own group after the Fujifilm films, named in full and labeled short', () => {
    expect(FILM_GROUPS.map((g) => g.maker)).toEqual(['Fujifilm', 'Leica']);
    const leica = FILM_GROUPS[1].films;
    expect(leica).toEqual(LEICA_LOOKS.map((l) => l.id));
    expect(BASE_FILMS.map((p) => p.filmSimulation)).toEqual([...FILM_GROUPS[0].films, ...leica]);
    expect(filmName('leica-contemporary')).toBe('Leica Contemporary');
    expect(filmLabel('leica-contemporary')).toBe('Contemporary');
    expect(filmLabel('classic-chrome')).toBe('Classic Chrome');
    for (const id of leica) {
      expect(SIMULATIONS[id].look).toBeDefined();
      expect(LUT_URLS[id]).toBeUndefined();
      expect(recipesForFilm(id)).toEqual([]);
    }
  });

  it('are chosen like any film', () => {
    const photo: Photo = {
      id: 'a', file: new Blob(), fileName: 'a.jpg', sourceSize: [400, 300], thumbnail: null as unknown as HTMLCanvasElement,
      recipe: null, customSettings: {}, transform: DEFAULT_TRANSFORM, frame: null, frameCaption: '', seed: 1,
    };
    const s = new EditorSession([photo]);
    s.selectFilm('leica-eternal');
    s.adjust({ grainEffect: 'weak' });
    expect(s.photo.recipe?.id).toBe('base-leica-eternal');
    expect(profileName(s.photo.recipe)).toBe('Leica Eternal');
    s.selectFilm('leica-teal');
    expect(s.photo.customSettings).toEqual({ grainEffect: 'weak' });
  });

  it('run through the pipeline like a HaldCLUT film', () => {
    const sepia = SIMULATIONS['leica-sepia'];
    const data = new Uint8ClampedArray([128, 128, 128, 255, 40, 90, 200, 255]);
    processPixels(data, 2, 1, { simulation: sepia, settings: {}, lut: bakeLook(sepia.look!) });
    const [r, g, b] = data;
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });
});

for (const { name, look } of LEICA_LOOKS) {
  describe(name, () => {
    const color = compileLook(look);
    const at = (r: number, g: number, b: number): Vec3 => { const out: Vec3 = [0, 0, 0]; color(r, g, b, out); return out; };

    it('bakes into a LUT that matches the look', () => {
      const n = 40000, src = randomColors(n), px = src.slice();
      applyHaldClut(px, bakeLook(look));
      const errors: number[] = [];
      for (let i = 0; i < n * 4; i += 4) {
        const exact = at(src[i] / 255, src[i + 1] / 255, src[i + 2] / 255);
        for (let c = 0; c < 3; c++) errors.push(Math.abs(px[i + c] - Math.round(exact[c] * 255)));
      }
      errors.sort((a, b) => a - b);
      expect(errors.reduce((a, b) => a + b, 0) / errors.length).toBeLessThan(0.2);
      // Only the most saturated colors, where the gamut's edge bends sharply, are smoothed over by more.
      expect(errors[Math.floor(errors.length * 0.99)]).toBeLessThanOrEqual(2);
    });

    it('keeps smooth gradients smooth', () => {
      // The input steps by at most 3; the Fujifilm films' LUTs step by up to 15 on it.
      const data = new Uint8ClampedArray(gradient.data);
      applyHaldClut(data, bakeLook(look));
      expect(largestStep(gradient.data, gradient.width, gradient.height)).toBeLessThanOrEqual(3);
      expect(largestStep(data, gradient.width, gradient.height)).toBeLessThanOrEqual(15);
    });

    it('keeps the gray scale in order', () => {
      let last = -1;
      for (let v = 0; v <= 255; v++) {
        const y = luminance(at(v / 255, v / 255, v / 255));
        expect(y).toBeGreaterThanOrEqual(last - 1e-9);
        last = y;
      }
    });

    if (look.mono) {
      it('makes black and white from the gray value alone', () => {
        const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        const toDisplay = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
        const [wr, wg, wb] = look.mono!;
        for (const [r, g, b] of [[0.9, 0.2, 0.1], [0.1, 0.6, 0.9], [0.3, 0.3, 0.8]]) {
          const v = toDisplay(wr * toLinear(r) + wg * toLinear(g) + wb * toLinear(b));
          at(r, g, b).forEach((c, k) => expect(c).toBeCloseTo(at(v, v, v)[k], 9));
        }
        if (!look.tint) for (const v of [0.1, 0.5, 0.9]) { const [r, g, b] = at(v, v, v); expect(r).toBeCloseTo(g, 9); expect(g).toBeCloseTo(b, 9); }
      });
    } else {
      it('keeps hues in order', () => {
        // A ring of colors of one lightness and chroma: their hues must come out in the same order, without folding.
        let last = 0, turned = 0;
        for (let h = 0; h <= 360; h += 1) {
          const [r, g, b] = oklabToDisplay(0.65, 0.07 * Math.cos((h * Math.PI) / 180), 0.07 * Math.sin((h * Math.PI) / 180));
          const [, A, B] = displayToOklab(...at(r, g, b));
          const hue = (Math.atan2(B, A) * 180) / Math.PI;
          if (h > 0) {
            const step = ((hue - last + 540) % 360) - 180;
            expect(step).toBeGreaterThan(0);
            turned += step;
          }
          last = hue;
        }
        expect(turned).toBeCloseTo(360, 6);
      });
    }
  });
}

describe('the looks keep their character', () => {
  const mid = (id: string) => { const out: Vec3 = [0, 0, 0]; compileLook(SIMULATIONS[id].look!)(0.5, 0.5, 0.5, out); return out; };
  it('tones the black-and-white looks', () => {
    const [sr, sg, sb] = mid('leica-sepia'), [br, bg, bb] = mid('leica-blue'), [lr, , lb] = mid('leica-selenium');
    expect(sr > sg && sg > sb).toBe(true);
    expect(bb > bg && bg > br).toBe(true);
    expect(lb).toBeGreaterThan(lr);
  });
  it('tints the color looks as Leica describes them', () => {
    const tint = (id: string) => { const [, a, b] = displayToOklab(...mid(id)); return (Math.atan2(b, a) * 180) / Math.PI; };
    expect(tint('leica-eternal')).toBeLessThan(-10); // magenta
    expect(tint('leica-eternal')).toBeGreaterThan(-60);
    expect(tint('leica-contemporary')).toBeGreaterThan(0); // reddish
    expect(tint('leica-contemporary')).toBeLessThan(45);
    expect(Math.abs(tint('leica-teal'))).toBeGreaterThan(150); // blue-green
    expect(tint('leica-brass')).toBeGreaterThan(45); // golden
    expect(tint('leica-brass')).toBeLessThan(90);
  });
});
