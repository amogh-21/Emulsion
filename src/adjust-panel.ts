/**
 * Adjustment controls (port of TuningPanel, plus the black mist filter). One builder serves the Films sidebar, which
 * edits the photo directly, and the Advanced Manual tab, which edits a draft. Values shown are the override, else
 * the profile's value, else the neutral default.
 */

import type { Settings } from './engine/pipeline';
import type { Profile } from './presets';

type Key = keyof Settings;
type Control =
  | { kind: 'slider'; key: Key; label: string; min: number; max: number }
  | { kind: 'segments'; key: Key; label: string; options: [string, string][]; hint?: string }
  | { kind: 'whiteBalance' };

const STRENGTHS: [string, string][] = [['off', 'Off'], ['weak', 'Weak'], ['strong', 'Strong']];

const SECTIONS: [string, Control[]][] = [
  ['Lens filter', [
    { kind: 'segments', key: 'blackMist', label: 'Black Mist', hint: 'Black mist filter grade: highlights glow and contrast softens',
      options: [['off', 'Off'], ['1/8', '1/8'], ['1/4', '1/4'], ['1/2', '1/2'], ['1', '1']] },
  ]],
  ['Tone', [
    { kind: 'segments', key: 'dynamicRange', label: 'Dynamic Range', hint: 'Lift shadows and hold highlights',
      options: [['DR100', 'DR100'], ['DR200', 'DR200'], ['DR400', 'DR400']] },
    { kind: 'slider', key: 'highlight', label: 'Highlight', min: -2, max: 4 },
    { kind: 'slider', key: 'shadow', label: 'Shadow', min: -2, max: 4 },
  ]],
  ['Color', [
    { kind: 'slider', key: 'color', label: 'Color', min: -4, max: 4 },
    { kind: 'segments', key: 'colorChromeEffect', label: 'Color Chrome', hint: 'Deeper color in saturated areas', options: STRENGTHS },
    { kind: 'segments', key: 'colorChromeFXBlue', label: 'Color Chrome FX Blue', hint: 'Deeper blues', options: STRENGTHS },
  ]],
  ['White balance', [
    { kind: 'whiteBalance' },
    { kind: 'slider', key: 'wbShiftRed', label: 'Shift Red', min: -9, max: 9 },
    { kind: 'slider', key: 'wbShiftBlue', label: 'Shift Blue', min: -9, max: 9 },
  ]],
  ['Detail', [
    { kind: 'slider', key: 'clarity', label: 'Clarity', min: -5, max: 5 },
    { kind: 'slider', key: 'sharpness', label: 'Sharpness', min: -4, max: 4 },
  ]],
  ['Grain', [
    { kind: 'segments', key: 'grainEffect', label: 'Grain Effect', options: STRENGTHS },
    { kind: 'segments', key: 'grainSize', label: 'Grain Size', options: [['small', 'Small'], ['large', 'Large']] },
  ]],
];

const WB_PRESETS: [string, string][] = [['auto', 'Auto'], ['daylight', 'Daylight'], ['shade', 'Shade'], ['cloudy', 'Cloudy'],
  ['tungsten', 'Tungsten'], ['fluorescent', 'Fluorescent']];
const DEFAULTS: Record<string, unknown> = {
  blackMist: 'off', grainEffect: 'off', colorChromeEffect: 'off', colorChromeFXBlue: 'off', grainSize: 'small',
  dynamicRange: 'DR100', whiteBalance: 'auto', whiteBalanceKelvin: 5500,
};

const first = (...values: unknown[]) => values.find((v) => v != null);
const signed = (v: number) => (v > 0 ? `+${v}` : String(v));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...children: Node[]):
  HTMLElementTagNameMap[K] {
  const e: HTMLElementTagNameMap[K] = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children);
  return e;
}

export class AdjustPanel {
  private custom: Settings = {};
  private readonly sliders = new Map<Key, { input: HTMLInputElement; output: HTMLOutputElement }>();
  private readonly segments = new Map<Key, HTMLElement>();
  private readonly resets: HTMLButtonElement[] = [];
  private readonly wb: { mode: HTMLElement; presets: HTMLElement; kelvinRow: HTMLElement; kelvin: HTMLInputElement;
    kelvinValue: HTMLOutputElement };
  private grainSizeCell!: HTMLElement;

  constructor(readonly root: HTMLElement, private readonly onChange: (settings: Settings) => void) {
    root.classList.add('adjust');
    let wb: AdjustPanel['wb'] | null = null;
    for (const [title, controls] of SECTIONS) {
      const section = el('section', {}, el('h3', { textContent: title }));
      for (const control of controls) {
        if (control.kind === 'whiteBalance') {
          const built = this.whiteBalanceCell();
          wb = built.parts;
          section.append(built.cell);
        } else if (control.kind === 'slider') {
          const input = el('input', { type: 'range', min: String(control.min), max: String(control.max), step: '1' });
          input.setAttribute('aria-label', control.label);
          input.addEventListener('input', () => this.set_({ [control.key]: +input.value }));
          // Double-click a slider to put it back.
          input.addEventListener('dblclick', () => this.reset([control.key]));
          const output = el('output');
          this.sliders.set(control.key, { input, output });
          section.append(this.cell(control.label, [control.key], input, [output]));
        } else {
          const box = this.segmented(control.options, (v) => this.set_({ [control.key]: v }));
          this.segments.set(control.key, box);
          const c = this.cell(control.label, [control.key], box, [], control.hint);
          if (control.key === 'grainSize') this.grainSizeCell = c;
          section.append(c);
        }
      }
      root.append(section);
    }
    this.wb = wb!;
  }

  /** Show a profile with its overrides; disabled controls stay visible but can't be changed. */
  set(profile: Profile, custom: Settings, enabled: boolean): void {
    this.custom = custom;
    const recipe = profile.settings as Record<string, unknown>, cu = custom as Record<string, unknown>;
    for (const [key, { input, output }] of this.sliders) {
      const value = first(cu[key], recipe[key], 0) as number;
      if (input.value !== String(value)) input.value = String(value);
      output.textContent = signed(value);
    }
    for (const [key, box] of this.segments) {
      const value = first(cu[key], recipe[key], DEFAULTS[key]);
      box.querySelectorAll<HTMLButtonElement>('.segment').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === value)));
    }
    this.grainSizeCell.hidden = first(cu.grainEffect, recipe.grainEffect, 'off') === 'off';

    // An explicit preset overrides profile Kelvin; explicit Kelvin takes priority.
    const kelvinMode = cu.whiteBalanceKelvin != null || (cu.whiteBalance == null && recipe.whiteBalanceKelvin != null);
    this.wb.mode.querySelectorAll<HTMLButtonElement>('.segment')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === (kelvinMode ? 'kelvin' : 'preset'))));
    this.wb.presets.hidden = kelvinMode;
    this.wb.kelvinRow.hidden = !kelvinMode;
    const preset = first(cu.whiteBalance, recipe.whiteBalance, 'auto');
    this.wb.presets.querySelectorAll<HTMLButtonElement>('.segment').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === preset)));
    const kelvin = first(cu.whiteBalanceKelvin, recipe.whiteBalanceKelvin, 5500) as number;
    if (this.wb.kelvin.value !== String(kelvin)) this.wb.kelvin.value = String(kelvin);
    this.wb.kelvinValue.textContent = `${kelvin} K`;

    for (const reset of this.resets) reset.disabled = !enabled || !reset.dataset.keys!.split(',').some((k) => k in cu);
    this.root.querySelectorAll<HTMLButtonElement | HTMLInputElement>('section button:not(.reset), section input')
      .forEach((control) => { control.disabled = !enabled; });
  }

  private set_(update: Settings): void {
    this.onChange({ ...this.custom, ...update });
  }

  private reset(keys: Key[]): void {
    const next: Record<string, unknown> = { ...this.custom };
    for (const key of keys) delete next[key];
    this.onChange(next as Settings);
  }

  private cell(label: string, keys: Key[], control: HTMLElement, extra: Node[] = [], hint?: string): HTMLElement {
    const reset = el('button', { className: 'reset', textContent: '↺', title: `Reset ${label}` });
    reset.dataset.keys = keys.join(',');
    reset.setAttribute('aria-label', `Reset ${label}`);
    reset.addEventListener('click', () => this.reset(keys));
    this.resets.push(reset);
    const name = el('span', { className: 'label', textContent: label });
    if (hint) name.title = hint;
    return el('div', { className: 'cell' }, el('div', { className: 'head' }, name, ...extra, reset), control);
  }

  private segmented(options: [string, string][], pick: (value: string) => void): HTMLElement {
    const box = el('div', { className: 'segments' });
    for (const [value, label] of options) {
      const b = el('button', { className: 'segment', textContent: label });
      b.dataset.value = value;
      b.addEventListener('click', () => pick(value));
      box.append(b);
    }
    return box;
  }

  private whiteBalanceCell(): { cell: HTMLElement; parts: AdjustPanel['wb'] } {
    const mode = this.segmented([['preset', 'Preset'], ['kelvin', 'Kelvin']], (m) => this.set_(m === 'kelvin'
      ? { whiteBalance: null, whiteBalanceKelvin: 5500 } : { whiteBalanceKelvin: null, whiteBalance: 'auto' }));
    mode.classList.add('compact');
    const presets = this.segmented(WB_PRESETS, (v) => this.set_({ whiteBalance: v, whiteBalanceKelvin: null }));
    const kelvin = el('input', { type: 'range', min: '2500', max: '10000', step: '100' });
    kelvin.setAttribute('aria-label', 'Color temperature');
    kelvin.addEventListener('input', () => this.set_({ whiteBalanceKelvin: +kelvin.value, whiteBalance: null }));
    const kelvinValue = el('output');
    const kelvinRow = el('div', { className: 'kelvin' }, kelvin, kelvinValue);
    const cell = this.cell('White Balance', ['whiteBalance', 'whiteBalanceKelvin'], el('div', { className: 'stack' }, presets, kelvinRow), [mode]);
    return { cell, parts: { mode, presets, kelvinRow, kelvin, kelvinValue } };
  }
}
