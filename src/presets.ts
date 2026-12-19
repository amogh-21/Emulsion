/** Films, HaldCLUT assets and the 100-recipe catalog from assets/, plus the Leica looks. */

import type { Settings, Simulation } from './engine/pipeline';
import { LEICA_LOOKS } from './leica';
import recipeOrder from '../assets/recipe-order.json';

export interface Profile {
  id: string;
  name: string;
  filmSimulation: string;
  profileKind?: 'base';
  author?: string;
  settings: Settings;
}

const FUJIFILM_FILMS: [string, string][] = [
  ['provia', 'Provia'], ['velvia', 'Velvia'], ['astia', 'Astia'], ['pro-400h', 'Pro 400H'], ['superia', 'Superia'],
  ['acros', 'Acros'], ['neopan', 'Neopan'], ['eterna', 'Eterna'], ['classic-chrome', 'Classic Chrome'],
  ['classic-neg', 'Classic Neg'],
];
export const FILMS: [string, string][] = [...FUJIFILM_FILMS, ...LEICA_LOOKS.map((l): [string, string] => [l.id, l.name])];
const FILM_NAMES = Object.fromEntries(FILMS);
/** Short names for the film strip, where films sit under their maker's name. */
const FILM_LABELS: Record<string, string> = Object.fromEntries(LEICA_LOOKS.map((l) => [l.id, l.label]));

/** The film strip's groups, in order. */
export const FILM_GROUPS: { maker: string; films: string[] }[] = [
  { maker: 'Fujifilm', films: FUJIFILM_FILMS.map(([id]) => id) },
  { maker: 'Leica', films: LEICA_LOOKS.map((l) => l.id) },
];

export const NEUTRAL_SETTINGS: Readonly<Settings> = Object.freeze({
  dynamicRange: 'DR100', highlight: 0, shadow: 0, color: 0, sharpness: 0, clarity: 0, wbShiftRed: 0,
  wbShiftBlue: 0, grainEffect: 'off', grainSize: 'small', colorChromeEffect: 'off', colorChromeFXBlue: 'off',
  whiteBalance: 'auto', blackMist: 'off',
});

const simulationModules = import.meta.glob<Simulation>('../assets/simulations/*.json',
  { eager: true, import: 'default' });
const recipeModules = import.meta.glob<Profile>('../assets/recipes/*.json', { eager: true, import: 'default' });
const lutUrls = import.meta.glob<string>('../assets/simulations/lut/*.png',
  { eager: true, query: '?url', import: 'default' });
const demoUrls = import.meta.glob<string>('../assets/demo/*.webp', { eager: true, query: '?url', import: 'default' });

const baseName = (path: string) => path.split('/').pop()!.replace(/\.[^.]+$/, '');

export const SIMULATIONS: Record<string, Simulation> = Object.fromEntries(
  Object.values(simulationModules).map((s) => [s.id, s]));
/** No film: the pipeline then applies only the adjustments. */
SIMULATIONS.original = { id: 'original', name: 'Original' };
for (const { id, name, look } of LEICA_LOOKS) SIMULATIONS[id] = { id, name, look };

// LUTs are resolved by simulation id (pro-400h.json names pro-400h.png, but the asset is pro400h.png).
const LUT_FILES: Record<string, string> = {
  provia: 'provia', velvia: 'velvia', astia: 'astia', 'classic-chrome': 'classic-chrome', acros: 'acros',
  neopan: 'neopan', superia: 'superia', 'pro-400h': 'pro400h',
};
export const LUT_URLS: Record<string, string> = Object.fromEntries(Object.entries(LUT_FILES).map(([id, file]) => [
  id, Object.entries(lutUrls).find(([path]) => baseName(path) === file)![1]]));

const byId = Object.fromEntries(Object.values(recipeModules).map((r) => [r.id, r]));
export const RECIPES: Profile[] = (recipeOrder as string[]).map((id) => byId[id]).filter(Boolean);

export const recipesForFilm = (film: string) => RECIPES.filter((r) => r.filmSimulation === film);

export const DEMO_PHOTOS = Object.entries(demoUrls).map(([path, url]) => ({ name: `${baseName(path)}.webp`, url }));

export const baseFilm = (film: string): Profile => ({
  id: `base-${film}`, name: FILM_NAMES[film] ?? film, filmSimulation: film, profileKind: 'base',
  settings: { ...NEUTRAL_SETTINGS },
});
export const BASE_FILMS = FILMS.map(([id]) => baseFilm(id));

export const isBase = (p: Profile | null) => !!p && p.profileKind === 'base';

/** Stands in for "no film" when a photo on Original has adjustments. Never shown by name. */
export const ORIGINAL_PROFILE: Profile = Object.freeze({
  id: 'original', name: 'Original', filmSimulation: 'original', settings: { ...NEUTRAL_SETTINGS },
});
export const filmName = (film: string) => FILM_NAMES[film] ?? film;
export const filmLabel = (film: string) => FILM_LABELS[film] ?? filmName(film);

export function profileName(p: Profile | null): string {
  if (!p) return 'Original';
  return isBase(p) ? filmName(p.filmSimulation) : `${filmName(p.filmSimulation)} · ${p.name}`;
}

function normalize(settings: Settings): Record<string, unknown> {
  const n: Record<string, unknown> = { ...NEUTRAL_SETTINGS };
  for (const [k, v] of Object.entries(settings)) if (v != null) n[k] = v;
  if (n.grainEffect === 'off') n.grainSize = 'small';
  if (n.whiteBalanceKelvin != null) n.whiteBalance = 'auto';
  return n;
}

/** Compare effective values; explicit neutral overrides are not modifications. */
export function hasModifiedSettings(p: Profile | null, overrides: Settings): boolean {
  if (!p) return false;
  const ref = normalize(p.settings), eff = normalize({ ...p.settings, ...overrides });
  return [...new Set([...Object.keys(ref), ...Object.keys(eff)])].some((k) => ref[k] !== eff[k]);
}

/** The profile to process a photo with: its film, or Original when only adjustments apply, or null for none. */
export function processingProfile(recipe: Profile | null, settings: Settings): Profile | null {
  return recipe ?? (hasModifiedSettings(ORIGINAL_PROFILE, settings) ? ORIGINAL_PROFILE : null);
}
