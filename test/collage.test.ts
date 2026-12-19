/** Collage geometry must match the desktop app (emulsion/collage.py); fixtures come from collage-expected.json. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLLAGE, FORMATS, LAYOUTS, STYLES, cellRects, fitSlots, getFormat, getStyle, pan, photoRect, spiralBand,
  spiralBinding,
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
