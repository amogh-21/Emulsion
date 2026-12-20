/** Collage geometry must match the desktop app (emulsion/collage.py); fixtures come from collage-expected.json. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLLAGE, FORMATS, LAYOUTS, STYLES, canvasSize, cellRects, fitSlots, frameSize, getFormat, getStyle, pan,
  photoRect, previewSize, slideFileName, spiralBand, spiralBinding,
} from '../src/collage-model';

const expected = JSON.parse(readFileSync(join(__dirname, 'collage-expected.json'), 'utf8'));
const near = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);

describe('collage sets', () => {
  it('has every format, layout and style of the desktop app', () => {
    expect(FORMATS.map((f) => f.id)).toEqual(['post', 'portrait', 'story']);
    expect(LAYOUTS.map((l) => l.id)).toEqual(['single', 'split', 'stack', 'feature-left', 'feature-top', 'triptych',
      'rows', 'grid-4', 'strip', 'column', 'mosaic', 'grid-6', 'grid-9']);
    expect(STYLES.map((s) => s.id)).toEqual(['clean', 'seamless', 'rounded', 'instant', 'film', 'midnight', 'notebook']);
  });

  it('matches cell, photo and binding geometry for every combination', () => {
    for (const e of expected.layouts) {
      const c = { ...DEFAULT_COLLAGE, format: e.format, layout: e.layout, style: e.style, spacing: e.spacing };
      const size = getFormat(e.format).size;
      const label = `${e.format}/${e.layout}/${e.style}/${e.spacing}`;
      const rects = cellRects(c, size);
      rects.forEach((r, i) => expect(near(r, e.rects[i]), `${label} cell ${i}: ${r} vs ${e.rects[i]}`).toBe(true));
      rects.forEach((r, i) => expect(near(photoRect(r, getStyle(e.style)), e.photo[i]), `${label} photo ${i}`).toBe(true));
      const b = spiralBinding(c, size);
      expect(b.vertical, label).toBe(e.binding[0]);
      expect(near([b.position, b.start, b.end], e.binding.slice(1)), `${label} binding`).toBe(true);
    }
  });

  it('fills slots like the desktop app', () => {
    for (const e of expected.fits) {
      const c = fitSlots({ ...DEFAULT_COLLAGE, layout: 'mosaic', slots: e.slots, framing: e.slots.map(() => ({ x: 0.2, y: 0.3, zoom: 2 })) }, e.n);
      expect(c.slots).toEqual(e.out);
      expect(c.framing.map((f) => [f.x, f.y, f.zoom])).toEqual(e.framing);
    }
  });

  it('pans like the desktop app', () => {
    for (const { args, out } of expected.pans) {
      const f = pan({ x: args[0][0], y: args[0][1], zoom: args[0][2] }, args[1], args[2], args[3], args[4]);
      expect([f.x, f.y, f.zoom].every((v, i) => Math.abs(v - out[i]) < 1e-9)).toBe(true);
    }
  });

  it('draws a spiral band with rings and holes', () => {
    const band = spiralBand(1000, 1080);
    expect(band.height).toBe(Math.ceil(0.17 * 1080));
    expect(band.alpha.reduce((m, v) => Math.max(m, v), 0)).toBeCloseTo(1);
    expect(band.holes.reduce((m, v) => Math.max(m, v), 0)).toBeGreaterThan(0.5);
  });
});

describe('scrolls', () => {
  const scroll = (layout: string, frames: number, style = 'clean', format = 'portrait') =>
    ({ ...DEFAULT_COLLAGE, layout, frames, style, format });

  it('repeats the format along the axis, one frame per photo', () => {
    expect(canvasSize(scroll('scroll-horizontal', 5))).toEqual([5400, 1350]);
    expect(canvasSize(scroll('scroll-vertical', 3))).toEqual([1080, 4050]);
    expect(previewSize(scroll('scroll-horizontal', 4))).toEqual([2880, 900]);
    expect(frameSize(scroll('scroll-vertical', 3), [1080, 4050])).toEqual([1080, 1350]);
    expect(canvasSize(scroll('grid-4', 7))).toEqual([1080, 1350]);
  });

  it('keeps 2 to 10 frames', () => {
    expect(canvasSize(scroll('scroll-horizontal', 14))[0]).toBe(10800);
    expect(canvasSize(scroll('scroll-horizontal', 1))[0]).toBe(2160);
  });

  it('lays out every frame like Single, so slides cut at frame edges match', () => {
    for (const style of STYLES.map((s) => s.id)) {
      for (const [layout, axis] of [['scroll-horizontal', 0], ['scroll-vertical', 1]] as const) {
        const c = scroll(layout, 4, style);
        const size = canvasSize(c), frame = getFormat(c.format).size;
        const single = cellRects({ ...c, layout: 'single' }, frame)[0];
        const rects = cellRects(c, size);
        expect(rects).toHaveLength(4);
        rects.forEach((r, i) => {
          const shifted = single.map((v, k) => (k % 2 === axis ? v + i * frame[axis] : v));
          if (style === 'film' && axis === 0) {
            // Sprockets run along the top and bottom, so the deep margin moves there.
            expect(r[1]).toBeGreaterThan(r[0] - i * frame[0]);
          } else {
            expect(r, `${style} ${layout} frame ${i}`).toEqual(shifted);
          }
          expect(r[axis] >= i * frame[axis] && r[axis + 2] <= (i + 1) * frame[axis]).toBe(true);
        });
      }
    }
  });

  it('fills each frame with a photo, repeating when there are fewer photos', () => {
    expect(fitSlots(scroll('scroll-vertical', 6), 10).slots).toEqual([0, 1, 2, 3, 4, 5]);
    expect(fitSlots(scroll('scroll-vertical', 4), 2).slots).toEqual([0, 1, 0, 1]);
  });

  it('binds a notebook scroll along a seam between frames', () => {
    const c = scroll('scroll-horizontal', 4, 'notebook');
    const b = spiralBinding(c, canvasSize(c));
    expect(b.vertical).toBe(true);
    expect(Math.abs(b.position - 2160)).toBeLessThan(20);
  });

  it('names slides in order', () => {
    expect(slideFileName('emulsion_scroll_post_2026-12-19_10-00.jpg', 2)).toBe('emulsion_scroll_post_2026-12-19_10-00_03.jpg');
  });
});
