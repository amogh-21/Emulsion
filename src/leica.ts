/**
 * Leica looks, approximated from Leica's published descriptions of its Leica Looks and in-camera black-and-white
 * film styles. Not Leica's own profiles: each is a parametric look (see engine/look.ts).
 */

import type { Look } from './engine/look';

export interface LookFilm {
  id: string;
  name: string;
  /** Short name for the film strip, where the looks sit under a Leica heading. */
  label: string;
  look: Look;
}

/** Linear-light luminance weights (Rec. 709). */
const LUMINANCE: [number, number, number] = [0.2126, 0.7152, 0.0722];

export const LEICA_LOOKS: LookFilm[] = [
  {
    // High contrast, soft saturation, warm and slightly washed-out colors: a classic cinema look.
    id: 'leica-classic', name: 'Leica Classic', label: 'Classic',
    look: {
      curve: [[0, 0.035], [0.15, 0.1], [0.5, 0.51], [0.85, 0.89], [1, 0.965]],
      saturation: 0.74,
      saturationByLightness: [[0.2, 0.95], [0.6, 1], [0.95, 0.8]],
      hues: [
        { hue: 140, width: 45, shift: -12, chroma: 0.8 },
        { hue: 255, width: 40, shift: -4, chroma: 0.85 },
      ],
      tint: [[0.1, 62, 0.006], [0.6, 66, 0.014], [1, 75, 0.012]],
    },
  },
  {
    // Bright shadows, natural colors and a subtle reddish tint, for soft, natural skin.
    id: 'leica-contemporary', name: 'Leica Contemporary', label: 'Contemporary',
    look: {
      curve: [[0, 0.012], [0.12, 0.16], [0.3, 0.355], [0.55, 0.6], [0.8, 0.83], [1, 1]],
      saturation: 0.96,
      hues: [{ hue: 60, width: 30, chroma: 0.92, lightness: 0.012 }],
      tint: [[0, 25, 0.01], [0.5, 25, 0.011], [1, 30, 0.007]],
    },
  },
  {
    // Striking contrast, bold saturation and a magenta tint.
    id: 'leica-eternal', name: 'Leica Eternal', label: 'Eternal',
    look: {
      curve: [[0, 0], [0.12, 0.075], [0.3, 0.255], [0.5, 0.5], [0.7, 0.75], [0.88, 0.93], [1, 1]],
      saturation: 1.15,
      saturationByLightness: [[0.3, 1.05], [0.9, 0.95]],
      hues: [{ hue: 140, width: 40, shift: 8, chroma: 0.9 }],
      tint: [[0.15, 335, 0.018], [0.5, 335, 0.014], [0.95, 340, 0.006]],
    },
  },
  {
    // A muted palette that brings out subtle contrasts.
    id: 'leica-chrome', name: 'Leica Chrome', label: 'Chrome',
    look: {
      curve: [[0, 0.012], [0.2, 0.17], [0.5, 0.5], [0.8, 0.825], [1, 0.985]],
      saturation: 0.68,
      hues: [
        { hue: 60, width: 30, chroma: 1.12 },
        { hue: 255, width: 40, chroma: 1.05, lightness: -0.025 },
        { hue: 140, width: 45, chroma: 0.9, lightness: -0.015 },
        { hue: 30, width: 25, lightness: -0.015 },
      ],
      tint: [[0.15, 230, 0.006], [0.5, 0, 0], [0.9, 75, 0.006]],
    },
  },
  {
    // A cool, cinematic mood of blue-green tones, for cities and landscapes.
    id: 'leica-teal', name: 'Leica Teal', label: 'Teal',
    look: {
      curve: [[0, 0.02], [0.2, 0.18], [0.5, 0.5], [0.8, 0.81], [1, 0.98]],
      saturation: 0.9,
      hues: [
        { hue: 145, width: 40, shift: 18, chroma: 0.8 },
        { hue: 260, width: 50, shift: -16, chroma: 0.8 },
      ],
      tint: [[0.1, 205, 0.022], [0.45, 205, 0.01], [0.85, 70, 0.004]],
    },
  },
  {
    // Cool, steely tones and smooth contrast: defined highlights and slightly brightened shadows.
    id: 'leica-silver', name: 'Leica Silver', label: 'Silver',
    look: {
      curve: [[0, 0.02], [0.15, 0.17], [0.5, 0.505], [0.8, 0.82], [0.95, 0.965], [1, 1]],
      saturation: 0.5,
      tint: [[0.1, 250, 0.016], [0.6, 245, 0.011], [1, 240, 0.006]],
    },
  },
  {
    // The warm glow of golden hour, with the emphasis on midtones and highlights.
    id: 'leica-brass', name: 'Leica Brass', label: 'Brass',
    look: {
      curve: [[0, 0], [0.2, 0.19], [0.5, 0.55], [0.8, 0.85], [1, 1]],
      saturation: 1.08,
      hues: [
        { hue: 70, width: 40, chroma: 1.12 },
        { hue: 255, width: 45, chroma: 0.82 },
        { hue: 140, width: 40, shift: -10, chroma: 0.9 },
      ],
      tint: [[0.1, 60, 0.006], [0.5, 64, 0.018], [0.9, 68, 0.02], [1, 72, 0.01]],
    },
  },
  {
    // Black and white with cool tones and soft contrast, after selenium-toned prints.
    id: 'leica-selenium', name: 'Leica Selenium', label: 'Selenium',
    look: {
      mono: [0.27, 0.63, 0.1],
      curve: [[0, 0.035], [0.25, 0.255], [0.5, 0.5], [0.75, 0.745], [1, 0.97]],
      tint: [[0.1, 285, 0.02], [0.4, 280, 0.016], [0.75, 270, 0.008], [1, 260, 0.003]],
    },
  },
  {
    // Brown and yellow tones, as in historical photographs.
    id: 'leica-sepia', name: 'Leica Sepia', label: 'Sepia',
    look: {
      mono: LUMINANCE,
      curve: [[0, 0.06], [0.25, 0.27], [0.5, 0.52], [0.75, 0.76], [1, 0.94]],
      tint: [[0.15, 55, 0.035], [0.45, 65, 0.055], [0.75, 75, 0.05], [1, 90, 0.025]],
    },
  },
  {
    // The Prussian blue of cyanotype prints.
    id: 'leica-blue', name: 'Leica Blue', label: 'Blue',
    look: {
      mono: LUMINANCE,
      curve: [[0, 0.1], [0.3, 0.3], [0.6, 0.62], [1, 0.96]],
      tint: [[0.25, 258, 0.1], [0.5, 252, 0.085], [0.75, 245, 0.05], [1, 240, 0.01]],
    },
  },
  {
    // The camera's black-and-white film styles.
    id: 'leica-bw-natural', name: 'Leica B&W Natural', label: 'B&W Natural',
    look: { mono: LUMINANCE, curve: [[0, 0], [0.25, 0.235], [0.5, 0.5], [0.75, 0.765], [1, 1]] },
  },
  {
    id: 'leica-bw-high-contrast', name: 'Leica B&W High Contrast', label: 'B&W Hi-Con',
    look: {
      mono: LUMINANCE,
      curve: [[0, 0], [0.12, 0.05], [0.3, 0.22], [0.5, 0.5], [0.7, 0.78], [0.88, 0.95], [1, 1]],
    },
  },
];
