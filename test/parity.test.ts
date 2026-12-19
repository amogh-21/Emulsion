/**
 * Every film and recipe must render exactly as it did when this engine was checked against the original Photochrome
 * engine's reference images, each matching within ±1. The snapshot holds a SHA-256 fingerprint of each rendering of
 * the test gradient; after a deliberate change to how films render, update it with `npx vitest -u`.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { parseHaldClut } from '../src/engine/haldclut';
import { processPixels, type Settings, type Simulation } from '../src/engine/pipeline';

const ASSETS = join(__dirname, '..', 'assets');
const FIXTURES = join(__dirname, 'fixtures');
const LUT_FILES: Record<string, string> = {
  provia: 'provia', velvia: 'velvia', astia: 'astia', 'classic-chrome': 'classic-chrome', acros: 'acros',
  neopan: 'neopan', superia: 'superia', 'pro-400h': 'pro400h',
};

const png = (path: string) => PNG.sync.read(readFileSync(path));
const cases: { id: string; filmSimulation: string; settings: Settings }[] =
  JSON.parse(readFileSync(join(FIXTURES, 'parity-cases.json'), 'utf8'));
const input = png(join(FIXTURES, 'gradient.png'));

describe('films and recipes render as verified against the original engine', () => {
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_, c) => {
    const simulation: Simulation = JSON.parse(readFileSync(join(ASSETS, 'simulations', `${c.filmSimulation}.json`), 'utf8'));
    const lutFile = LUT_FILES[c.filmSimulation];
    const lutPng = lutFile && png(join(ASSETS, 'simulations', 'lut', `${lutFile}.png`));
    const lut = lutPng ? parseHaldClut(lutPng.data, lutPng.width, lutPng.height) : null;
    const data = new Uint8ClampedArray(input.data);
    processPixels(data, input.width, input.height, { simulation, settings: c.settings, lut });
    expect(createHash('sha256').update(data).digest('hex')).toMatchSnapshot();
  });
});
