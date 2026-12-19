/** Worker pool for the color pipeline. Requests in a lane are latest-wins: stale ones resolve to null unrun. */

import type { WorkRequest } from './worker';
import type { Settings } from './engine/pipeline';
import { LUT_URLS, SIMULATIONS, type Profile } from './presets';
import { canvas, ctx2d } from './render';

interface Job {
  request: Omit<WorkRequest, 'id'>;
  lane?: string;
  resolve: (data: Uint8ClampedArray | null) => void;
  reject: (error: Error) => void;
}

const POOL_SIZE = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));

class Processor {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: Job[] = [];
  private running = new Map<number, Job>();
  private nextId = 1;

  constructor() {
    for (let i = 0; i < POOL_SIZE; i++) {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event) => this.finish(worker, event.data);
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  /** Color a canvas with a profile and settings. Resolves to a new canvas, or null if superseded in its lane. */
  async process(source: HTMLCanvasElement, profile: Profile, settings: Settings, seed: number, lane?: string):
    Promise<HTMLCanvasElement | null> {
    const simulation = SIMULATIONS[profile.filmSimulation];
    if (!simulation) throw new Error(`Simulation ${profile.filmSimulation} was not found`);
    const { width, height } = source;
    const image = ctx2d(source).getImageData(0, 0, width, height);
    const merged = { ...profile.settings, ...settings };
    for (const key of Object.keys(merged) as (keyof Settings)[]) if (merged[key] == null) delete merged[key];
    const data = await new Promise<Uint8ClampedArray | null>((resolve, reject) => {
      if (lane) {
        this.queue = this.queue.filter((job) => job.lane !== lane || (job.resolve(null), false));
      }
      this.queue.push({
        request: { pixels: image.data.buffer as ArrayBuffer, width, height, simulation,
          lutUrl: LUT_URLS[simulation.id] ?? null, settings: merged, seed },
        lane, resolve, reject,
      });
      this.pump();
    });
    if (!data) return null;
    const out = canvas(width, height);
    ctx2d(out).putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    return out;
  }

  private pump(): void {
    while (this.idle.length && this.queue.length) {
      const worker = this.idle.pop()!, job = this.queue.shift()!;
      const id = this.nextId++;
      this.running.set(id, job);
      (worker as Worker & { jobId?: number }).jobId = id;
      worker.postMessage({ ...job.request, id }, [job.request.pixels]);
    }
  }

  private finish(worker: Worker, message: { id: number; pixels?: ArrayBuffer; error?: string }): void {
    const job = this.running.get(message.id);
    this.running.delete(message.id);
    this.idle.push(worker);
    if (job) {
      if (message.error) job.reject(new Error(message.error));
      else job.resolve(new Uint8ClampedArray(message.pixels!));
    }
    this.pump();
  }
}

export const processor = new Processor();
