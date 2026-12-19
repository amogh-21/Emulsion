/// <reference lib="webworker" />
/** Runs the color pipeline off the main thread. LUTs are fetched and parsed, or baked from a look, once per film. */

import { parseHaldClut, type HaldClut } from './engine/haldclut';
import { bakeLook } from './engine/look';
import { processPixels, type Settings, type Simulation } from './engine/pipeline';

export interface WorkRequest {
  id: number;
  pixels: ArrayBuffer;
  width: number;
  height: number;
  simulation: Simulation;
  lutUrl: string | null;
  settings: Settings;
  seed: number;
}

const luts = new Map<string, Promise<HaldClut>>();

function loadLut(url: string): Promise<HaldClut> {
  let lut = luts.get(url);
  if (!lut) {
    lut = (async () => {
      const blob = await (await fetch(url)).blob();
      const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const c = new OffscreenCanvas(bitmap.width, bitmap.height);
      const g = c.getContext('2d', { colorSpace: 'srgb' })!;
      g.drawImage(bitmap, 0, 0);
      return parseHaldClut(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    })();
    lut.catch(() => luts.delete(url));
    luts.set(url, lut);
  }
  return lut;
}

const baked = new Map<string, HaldClut>();

function lutFor(simulation: Simulation, lutUrl: string | null): HaldClut | null | Promise<HaldClut> {
  if (lutUrl) return loadLut(lutUrl);
  if (!simulation.look) return null;
  let lut = baked.get(simulation.id);
  if (!lut) baked.set(simulation.id, lut = bakeLook(simulation.look));
  return lut;
}

self.onmessage = async (event: MessageEvent<WorkRequest>) => {
  const { id, pixels, width, height, simulation, lutUrl, settings, seed } = event.data;
  try {
    const lut = await lutFor(simulation, lutUrl);
    const data = new Uint8ClampedArray(pixels);
    processPixels(data, width, height, { simulation, settings, lut, seed });
    self.postMessage({ id, pixels }, [pixels]);
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
