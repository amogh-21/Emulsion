/** Collage mode: panel controls, stage interaction, preview and export (port of the collage parts of main_window.py). */

import {
  DEFAULT_COLLAGE, DEFAULT_FRAMING, FORMATS, LAYOUTS, MAX_FRAMES, MIN_FRAMES, SCROLLS, STYLES, canvasSize,
  cellRects, clampFrames, collageFileName, fitSlots, frameCount, frameSize, getFormat, getScroll, getStyle,
  isDefaultFraming, layoutName, pan, photoRect, previewSize, slideFileName, zoomed, type Caption, type Collage,
  type Framing, type Rect,
} from './collage-model';
import {
  captionBounds, captionFonts, defaultCaptionFont, drawCaptions, layoutIcon, renderCollage, type SourceOf,
} from './collage-render';
import { canvasToJpeg, createZip, download, withExif } from './exporter';
import { decode } from './media';
import { processingProfile } from './presets';
import { processor } from './processor';
import { canvas, ctx2d, renderTransform } from './render';
import type { EditorSession, Photo } from './session';

export interface Host {
  session(): EditorSession | null;
  active(): boolean;
  busy(): boolean;
  setBusy(on: boolean): void;
  /** The photo's committed geometry at preview resolution. */
  geometry(photo: Photo): HTMLCanvasElement;
  refresh(): void;
  layout(): void;
  banner(text: string): void;
  progress(title: string, text: string): void;
  closeProgress(): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const CAPTION_COLORS: [[number, number, number], string][] = [
  [[255, 255, 255], 'White'], [[246, 240, 226], 'Cream'], [[24, 24, 26], 'Black'], [[242, 196, 72], 'Yellow'], [[206, 62, 50], 'Red'],
];
const ICON_SIZE = 128;
const CLICK_SLOP = 4;
const HIT_PAD = 6; // display pixels around a caption that still grab it

let host: Host;
let collage: Collage = { ...DEFAULT_COLLAGE };
let selected: number | null = null;
let result: { key: string; canvas: HTMLCanvasElement } | null = null;
let rendering = false;
let pending = false;
let error: string | null = null;
let hoverCell: number | null = null;
let drag:
  | { kind: 'cell'; cell: number; start: [number, number]; framing: Framing; moved: boolean }
  | { kind: 'caption'; index: number; start: [number, number]; origin: [number, number] }
  | null = null;
let iconKey = '';

const photos = () => host.session()?.photos ?? [];

function key(): string {
  const editState = photos().map((p) => [p.id, p.recipe?.id, p.customSettings, p.transform]);
  return JSON.stringify([{ ...collage, captions: [] }, editState]);
}

export const ready = () => result?.key === key() && !error;

export function label(): string {
  const f = getFormat(collage.format), frames = getScroll(collage.layout) ? ` ×${frameCount(collage)}` : '';
  return `${f.name} ${f.size[0]}×${f.size[1]}${frames} · ${layoutName(collage)} · ${getStyle(collage.style).name}`;
}

/** The axis the collage scrolls along, for laying out the stage; null unless it's a scroll. */
export const scrollAxis = () => (host.active() ? getScroll(collage.layout)?.axis ?? null : null);
export const frames = () => frameCount(collage);

/** Captions are sized against one frame's width. */
const captionUnit = (size: [number, number]) => frameSize(collage, size)[0];

// ==========================================================================================
// Preview
// ==========================================================================================

/** Render one collage at a time; changes made meanwhile render as soon as it finishes. */
async function renderPreview(): Promise<void> {
  if (!host.active()) return;
  if (rendering) { pending = true; return; }
  const k = key();
  if (result?.key === k) return;
  rendering = true;
  try {
    const source: SourceOf = async (p) => host.geometry(p);
    const image = await renderCollage(collage, photos(), previewSize(collage), source, 'collage');
    if (image) { result = { key: k, canvas: image }; error = null; }
  } catch (e) {
    error = (e as Error).message;
    host.banner(`Collage unavailable: ${error}`);
  } finally {
    rendering = false;
    draw();
    host.refresh();
    if (pending) { pending = false; void renderPreview(); }
  }
}

/** The rendered collage, then captions, then the hover and selection outlines. */
export function draw(): void {
  if (!result || !host.active()) return;
  const target = $<HTMLCanvasElement>('preview');
  const { width, height } = result.canvas;
  if (target.width !== width || target.height !== height) { target.width = width; target.height = height; }
  const g = ctx2d(target);
  g.drawImage(result.canvas, 0, 0);
  drawCaptions(target, collage.captions, captionUnit([width, height]));
  const scale = displayScale();
  if (hoverCell !== null && !drag && hoverCell < collage.slots.length) {
    const [l, t, r, b] = previewPhotoRects()[hoverCell];
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 2 * scale;
    g.strokeRect(l + g.lineWidth / 2, t + g.lineWidth / 2, r - l - g.lineWidth, b - t - g.lineWidth);
  }
  collage.captions.forEach((c, i) => {
    const pad = HIT_PAD * scale;
    const [l, t, r, b] = captionBounds(c, [width, height], captionUnit([width, height]));
    const box: Rect = [l - pad, t - pad, r + pad, b + pad];
    g.save();
    g.beginPath(); g.roundRect(box[0], box[1], box[2] - box[0], box[3] - box[1], 4 * scale);
    g.strokeStyle = 'rgba(0,0,0,0.47)'; g.lineWidth = 3 * scale; g.stroke();
    if (i === selected) g.setLineDash([5 * scale, 4 * scale]);
    g.strokeStyle = `rgba(255,255,255,${i === selected ? 0.94 : 0.59})`; g.lineWidth = 1.5 * scale; g.stroke();
    g.restore();
  });
  host.layout();
}

/** Preview pixels per display pixel. */
function displayScale(): number {
  const box = $('photo').getBoundingClientRect();
  return box.width ? $<HTMLCanvasElement>('preview').width / box.width : 1;
}

function previewPhotoRects(): Rect[] {
  const style = getStyle(collage.style);
  return cellRects(collage, previewSize(collage)).map((r) => photoRect(r, style));
}

/** Pointer position in preview pixels. */
function toPreview(e: { clientX: number; clientY: number }): [number, number] {
  const box = $('photo').getBoundingClientRect(), s = displayScale();
  return [(e.clientX - box.left) * s, (e.clientY - box.top) * s];
}

function cellAt([x, y]: [number, number]): number | null {
  const i = previewPhotoRects().findIndex(([l, t, r, b]) => x >= l && x < r && y >= t && y < b);
  return i < 0 ? null : i;
}

function captionAt([x, y]: [number, number]): number | null {
  const size = previewSize(collage), pad = HIT_PAD * displayScale();
  for (let i = collage.captions.length - 1; i >= 0; i--) {
    const [l, t, r, b] = captionBounds(collage.captions[i], size, captionUnit(size));
    if (x >= l - pad && x <= r + pad && y >= t - pad && y <= b + pad) return i;
  }
  return null;
}

// ==========================================================================================
// State changes
// ==========================================================================================

function change(update: Partial<Collage>): void {
  if (!host.active() || host.busy()) return;
  // A new scroll starts with one frame per photo.
  if (update.layout && getScroll(update.layout) && !getScroll(collage.layout) && update.frames === undefined) {
    update = { ...update, frames: clampFrames(photos().length) };
  }
  collage = fitSlots({ ...collage, ...update }, photos().length);
  sync();
}

function setFraming(cell: number, framing: Framing): void {
  if (cell < collage.framing.length) change({ framing: collage.framing.map((f, i) => (i === cell ? framing : f)) });
}

function shuffle(): void {
  const slots = collage.slots;
  if (new Set(slots).size < 2) return;
  let order = slots.map((_, i) => i);
  while (order.every((o, i) => slots[o] === slots[i])) order = order.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
  // Each photo keeps its framing as it moves.
  change({ slots: order.map((i) => slots[i]), framing: order.map((i) => collage.framing[i]) });
}

/** A photo already in another cell swaps places, with its framing, with this cell's photo. */
function setSlot(cell: number, photo: number): void {
  const slots = [...collage.slots], framing = [...collage.framing];
  if (photo === slots[cell]) return;
  const other = slots.indexOf(photo);
  if (other >= 0) {
    slots[other] = slots[cell];
    framing[other] = framing[cell];
    framing[cell] = collage.framing[other];
  } else {
    framing[cell] = DEFAULT_FRAMING;
  }
  slots[cell] = photo;
  change({ slots, framing });
}

const withoutBlank = (keep: number | null) => collage.captions.filter((c, i) => i === keep || c.text.trim());

/** Select a caption, dropping any other caption whose text was cleared. */
function selectCaption(index: number | null): void {
  if (index === selected) return;
  const kept = withoutBlank(index);
  selected = index === null ? null : kept.indexOf(collage.captions[index]);
  if (kept.length !== collage.captions.length) change({ captions: kept });
  else sync();
}

/** The middle of the part of the collage in view, as fractions of the canvas: a scroll may be partly scrolled away. */
function visibleCenter(): [number, number] {
  const view = $('stage').getBoundingClientRect(), box = $('photo').getBoundingClientRect();
  if (!box.width || !box.height) return [0.5, 0.5];
  const middle = (a0: number, a1: number, b0: number, b1: number) => (Math.max(a0, b0) + Math.min(a1, b1)) / 2;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return [clamp((middle(view.left, view.right, box.left, box.right) - box.left) / box.width),
    clamp((middle(view.top, view.bottom, box.top, box.bottom) - box.top) / box.height)];
}

function addCaption(): void {
  const n = collage.captions.length;
  const [x, y] = visibleCenter();
  const frameHeight = 1 / (getScroll(collage.layout)?.axis === 'vertical' ? frameCount(collage) : 1);
  // Stagger new captions so they don't land exactly on top of each other.
  const caption: Caption = {
    text: 'Add text', x, y: Math.min(1, y + (n % 5) * 0.08 * frameHeight), font: defaultCaptionFont(), size: 0.06, color: [255, 255, 255],
  };
  selected = null;
  change({ captions: [...withoutBlank(null), caption] });
  selectCaption(collage.captions.length - 1);
  focusCaptionText();
}

function changeCaption(update: Partial<Caption>): void {
  if (selected === null || selected >= collage.captions.length) return;
  change({ captions: collage.captions.map((c, i) => (i === selected ? { ...c, ...update } : c)) });
}

function removeCaption(): void {
  if (selected === null) return;
  const captions = collage.captions.filter((_, i) => i !== selected);
  selected = null;
  change({ captions });
}

function focusCaptionText(): void {
  const input = $<HTMLInputElement>('caption-text');
  input.focus();
  input.select();
}

// ==========================================================================================
// Panel
// ==========================================================================================

function setPressed(el: Element, on: boolean): void { el.setAttribute('aria-pressed', String(on)); }

function segments(containerId: string, options: { id: string; name: string; title?: string }[], pick: (id: string) => void): void {
  $(containerId).replaceChildren(...options.map((o) => {
    const b = Object.assign(document.createElement('button'), { className: 'segment', textContent: o.name, title: o.title ?? '' });
    b.dataset.value = o.id;
    b.addEventListener('click', () => pick(o.id));
    return b;
  }));
}

function buildPanel(): void {
  segments('collage-formats', FORMATS.map((f) => ({ ...f, title: `${f.name} · ${f.size[0]}×${f.size[1]}` })), (format) => change({ format }));
  segments('collage-styles', STYLES, (style) => change({ style }));
  $('collage-spacing').addEventListener('input', (e) => change({ spacing: +(e.target as HTMLInputElement).value }));
  $('collage-shuffle').addEventListener('click', shuffle);
  const framesInput = $<HTMLInputElement>('collage-frames');
  Object.assign(framesInput, { min: String(MIN_FRAMES), max: String(MAX_FRAMES) });
  framesInput.addEventListener('input', () => change({ frames: clampFrames(+framesInput.value) }));

  const tiles = [
    ...LAYOUTS.map((l) => ({ id: l.id, name: l.name, title: `${l.name} · ${l.cells.length} photo${l.cells.length > 1 ? 's' : ''}` })),
    ...SCROLLS.map((s) => ({ id: s.id, name: s.name, title: `${s.title} · ${MIN_FRAMES}–${MAX_FRAMES} photos stitched into one strip` })),
  ];
  $('collage-layouts').replaceChildren(...tiles.map((layout) => {
    const b = document.createElement('button');
    b.className = 'film layout';
    b.dataset.value = layout.id;
    b.title = layout.title;
    b.append(canvas(ICON_SIZE, ICON_SIZE), Object.assign(document.createElement('span'), { textContent: layout.name }));
    b.addEventListener('click', () => change({ layout: layout.id }));
    return b;
  }));

  $('caption-add').addEventListener('click', addCaption);
  $('caption-text').addEventListener('input', (e) => changeCaption({ text: (e.target as HTMLInputElement).value }));
  $('caption-font').addEventListener('change', (e) => changeCaption({ font: (e.target as HTMLSelectElement).value }));
  $('caption-size').addEventListener('input', (e) =>
    changeCaption({ size: +(e.target as HTMLInputElement).value / getFormat(collage.format).size[0] }));
  $('caption-remove').addEventListener('click', removeCaption);
  const swatches = CAPTION_COLORS.map(([color, name]) => {
    const b = Object.assign(document.createElement('button'), { className: 'swatch', title: name });
    b.style.background = `rgb(${color})`;
    b.dataset.color = String(color);
    b.addEventListener('click', () => changeCaption({ color }));
    return b;
  });
  const custom = Object.assign(document.createElement('button'), { className: 'swatch custom', title: 'Other color' });
  const picker = Object.assign(document.createElement('input'), { type: 'color' });
  picker.addEventListener('input', () => {
    const v = picker.value;
    changeCaption({ color: [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number] });
  });
  custom.append(picker);
  $('caption-colors').replaceChildren(...swatches, custom);

  $('picker-reset').addEventListener('click', () => {
    if (pickerCell !== null) setFraming(pickerCell, DEFAULT_FRAMING);
    closePicker();
  });
}

function fillFonts(): void {
  const select = $<HTMLSelectElement>('caption-font');
  if (select.options.length) return;
  for (const { value, label: text } of captionFonts()) {
    const option = new Option(text, value);
    option.style.fontFamily = value;
    select.add(option);
  }
}

/** Sync the panel and stage label to the collage, and start a preview if anything changed. */
export function sync(): void {
  if (!host.active()) return;
  collage = fitSlots(collage, photos().length);
  const disabled = host.busy();
  document.querySelectorAll<HTMLButtonElement>('#collage-formats .segment').forEach((b) => setPressed(b, b.dataset.value === collage.format));
  document.querySelectorAll<HTMLButtonElement>('#collage-styles .segment').forEach((b) => setPressed(b, b.dataset.value === collage.style));
  document.querySelectorAll<HTMLButtonElement>('#collage-layouts .film').forEach((b) => setPressed(b, b.dataset.value === collage.layout));
  document.querySelectorAll<HTMLButtonElement>('#dock-collage button, #dock-collage input, #dock-collage select')
    .forEach((el) => { (el as HTMLButtonElement).disabled = disabled; });
  $<HTMLInputElement>('collage-spacing').value = String(collage.spacing);
  $('collage-spacing-value').textContent = `${Math.round(collage.spacing * 100)}%`;
  $<HTMLButtonElement>('collage-shuffle').disabled = disabled || new Set(collage.slots).size < 2;
  const scroll = getScroll(collage.layout);
  $('collage-frames-field').hidden = !scroll;
  $<HTMLInputElement>('collage-frames').value = String(frameCount(collage));
  $('collage-frames-value').textContent = String(frameCount(collage));
  $('picker-hint').textContent = scroll
    ? 'Drag a photo to move it, pinch or ⌘/Ctrl+scroll to zoom'
    : 'Drag a photo to move it, scroll to zoom';

  const k = `${collage.format}|${collage.style}|${collage.spacing}`;
  if (k !== iconKey) {
    iconKey = k;
    document.querySelectorAll<HTMLButtonElement>('#collage-layouts .film').forEach((b) => {
      const icon = layoutIcon({ ...collage, layout: b.dataset.value! }, ICON_SIZE);
      ctx2d(b.querySelector('canvas')!).clearRect(0, 0, ICON_SIZE, ICON_SIZE);
      ctx2d(b.querySelector('canvas')!).drawImage(icon, 0, 0);
    });
  }

  // Caption controls: without a selection, only Add text is available.
  const caption = selected !== null ? collage.captions[selected] : null;
  for (const id of ['caption-text', 'caption-font', 'caption-size', 'caption-remove']) $<HTMLInputElement>(id).disabled = disabled || !caption;
  document.querySelectorAll<HTMLButtonElement>('#caption-colors .swatch').forEach((b) => {
    b.disabled = disabled || !caption;
    setPressed(b, !!caption && (b.dataset.color
      ? b.dataset.color === String(caption.color)
      : !CAPTION_COLORS.some(([c]) => String(c) === String(caption.color))));
  });
  $<HTMLInputElement>('caption-add').disabled = disabled;
  const text = $<HTMLInputElement>('caption-text'), size = $<HTMLInputElement>('caption-size');
  if (caption) {
    fillFonts();
    if (text.value !== caption.text) text.value = caption.text;
    $<HTMLSelectElement>('caption-font').value = caption.font;
    const px = Math.round(caption.size * getFormat(collage.format).size[0]);
    size.value = String(px);
    $('caption-size-value').textContent = `${px} px`;
  } else {
    text.value = '';
    $('caption-size-value').textContent = '';
  }

  void renderPreview();
  draw();
  host.refresh();
}

// ==========================================================================================
// Photo picker
// ==========================================================================================

let pickerCell: number | null = null;

function openPicker(cell: number, x: number, y: number): void {
  const picker = $('picker'), grid = $('picker-grid');
  pickerCell = cell;
  grid.replaceChildren(...photos().map((photo, i) => {
    const b = document.createElement('button');
    b.className = 'film';
    b.title = `Photo ${i + 1}`;
    setPressed(b, i === collage.slots[cell]);
    const thumb = canvas(1, 1);
    b.append(thumb);
    const small = squareThumb(host.geometry(photo), 136);
    const show = (c: HTMLCanvasElement) => { thumb.width = c.width; thumb.height = c.height; ctx2d(thumb).drawImage(c, 0, 0); };
    const profile = processingProfile(photo.recipe, photo.customSettings);
    if (profile) void processor.process(small, profile, photo.customSettings, photo.seed, `picker-${i}`).then((c) => c && show(c));
    else show(small);
    b.addEventListener('click', () => { setSlot(cell, i); closePicker(); });
    return b;
  }));
  $<HTMLButtonElement>('picker-reset').disabled = isDefaultFraming(collage.framing[cell]);
  picker.hidden = false;
  const { width, height } = picker.getBoundingClientRect();
  picker.style.left = `${Math.min(Math.max(8, x), innerWidth - width - 8)}px`;
  picker.style.top = `${Math.min(Math.max(8, y), innerHeight - height - 8)}px`;
}

export function closePicker(): void {
  $('picker').hidden = true;
  pickerCell = null;
}

function squareThumb(src: HTMLCanvasElement, size: number): HTMLCanvasElement {
  const side = Math.min(src.width, src.height);
  const out = canvas(size, size), g = ctx2d(out);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 0, 0, size, size);
  return out;
}

// ==========================================================================================
// Stage interaction
// ==========================================================================================

function pointerDown(e: PointerEvent): void {
  if (!host.active() || host.busy() || e.button !== 0) return;
  closePicker();
  const point = toPreview(e);
  const caption = captionAt(point);
  if (caption !== null) {
    selectCaption(caption);
    const c = collage.captions[selected!];
    drag = { kind: 'caption', index: selected!, start: [e.clientX, e.clientY], origin: [c.x, c.y] };
  } else {
    const cell = cellAt(point);
    if (cell === null) { selectCaption(null); return; }
    selectCaption(null);
    drag = { kind: 'cell', cell, start: [e.clientX, e.clientY], framing: collage.framing[cell], moved: false };
  }
  $('photo').setPointerCapture(e.pointerId);
  e.preventDefault();
}

function pointerMove(e: PointerEvent): void {
  if (!host.active()) return;
  if (!drag) {
    const point = toPreview(e);
    const overCaption = captionAt(point) !== null;
    const cell = overCaption ? null : cellAt(point);
    $('photo').style.cursor = overCaption ? 'move' : cell !== null ? 'grab' : '';
    if (cell !== hoverCell) { hoverCell = cell; draw(); }
    return;
  }
  const box = $('photo').getBoundingClientRect();
  const dxPx = e.clientX - drag.start[0], dyPx = e.clientY - drag.start[1];
  if (drag.kind === 'caption') {
    const [ox, oy] = drag.origin;
    changeCaption({ x: Math.min(1, Math.max(0, ox + dxPx / box.width)), y: Math.min(1, Math.max(0, oy + dyPx / box.height)) });
    return;
  }
  if (!drag.moved && Math.abs(dxPx) + Math.abs(dyPx) > CLICK_SLOP) {
    drag.moved = true;
    $('photo').style.cursor = 'grabbing';
  }
  if (!drag.moved) return;
  // Pan in fractions of the cell, against the cell's size at export resolution.
  const s = 1 / displayScale();
  const [l, t, r, b] = previewPhotoRects()[drag.cell];
  const exportRect = photoRect(cellRects(collage, canvasSize(collage))[drag.cell], getStyle(collage.style));
  const src = host.geometry(photos()[collage.slots[drag.cell]]);
  setFraming(drag.cell, pan(drag.framing, dxPx / ((r - l) * s), dyPx / ((b - t) * s), [src.width, src.height],
    [exportRect[2] - exportRect[0], exportRect[3] - exportRect[1]]));
}

function pointerUp(e: PointerEvent): void {
  if (!drag) return;
  const done = drag;
  drag = null;
  $('photo').style.cursor = '';
  if (done.kind === 'cell' && !done.moved) openPicker(done.cell, e.clientX, e.clientY);
  draw();
}

function wheel(e: WheelEvent): void {
  if (!host.active() || host.busy()) return;
  const scroll = getScroll(collage.layout);
  if (scroll && !e.ctrlKey && !e.metaKey) {
    // In a scroll the wheel moves along the strip; a pinch (ctrlKey) or ⌘/Ctrl+wheel zooms the photo instead.
    if (scroll.axis === 'horizontal' && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      $('stage').scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? $('stage').clientWidth : 1);
    }
    return;
  }
  const point = toPreview(e);
  const cell = captionAt(point) !== null ? null : cellAt(point);
  if (cell === null) return;
  e.preventDefault();
  setFraming(cell, zoomed(collage.framing[cell], collage.framing[cell].zoom - e.deltaY / 1000));
}

/** Collage shortcuts; returns true when handled. */
export function onKey(e: KeyboardEvent, typing: boolean): boolean {
  if (!host.active()) return false;
  if (e.key === 'Escape') {
    if (!$('picker').hidden) closePicker();
    else if (selected !== null) { if (typing) (e.target as HTMLElement).blur(); selectCaption(null); }
    return true;
  }
  if (typing) return false;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) { removeCaption(); return true; }
  return false;
}

// ==========================================================================================
// Lifecycle and export
// ==========================================================================================

export function init(h: Host): void {
  host = h;
  buildPanel();
  const photo = $('photo');
  photo.addEventListener('pointerdown', pointerDown);
  photo.addEventListener('pointermove', pointerMove);
  photo.addEventListener('pointerup', pointerUp);
  photo.addEventListener('pointercancel', () => { drag = null; });
  photo.addEventListener('pointerleave', () => { if (!drag && hoverCell !== null) { hoverCell = null; draw(); } });
  photo.addEventListener('dblclick', (e) => {
    if (!host.active()) return;
    const caption = captionAt(toPreview(e));
    if (caption !== null) { selectCaption(caption); focusCaptionText(); }
  });
  $('stage').addEventListener('wheel', wheel, { passive: false });
  $('stage').addEventListener('scroll', () => { if (host.active()) closePicker(); });
  document.addEventListener('pointerdown', (e) => {
    if (!$('picker').hidden && !$('picker').contains(e.target as Node) && !$('photo').contains(e.target as Node)) closePicker();
  });
  $('export-collage').addEventListener('click', () => void exportCollage());
  $('export-slides').addEventListener('click', () => void exportCollage(true));
}

export function enter(): void {
  hoverCell = null;
  fillFonts();
  sync();
}

export function leave(): void {
  closePicker();
  drag = null;
  hoverCell = null;
  if (selected !== null) { const kept = withoutBlank(null); selected = null; collage = { ...collage, captions: kept }; }
  $('photo').style.cursor = '';
}

/** Whether the collage is a scroll, which can also export as slides. */
export const isScroll = () => !!getScroll(collage.layout);

/**
 * Render at the format's Instagram size from full-resolution sources. With slides, a scroll is cut into one JPEG per
 * frame, in a ZIP, to post as a carousel that swipes across the strip.
 */
export async function exportCollage(slides = false): Promise<void> {
  if (!host.active() || host.busy() || !ready()) return;
  const snapshot = fitSlots(collage, photos().length), list = [...photos()];
  slides &&= !!getScroll(snapshot.layout);
  host.setBusy(true);
  host.progress(getScroll(snapshot.layout) ? `Exporting scroll${slides ? ' slides' : ''}…` : 'Exporting collage…', label());
  try {
    const sources = new Map<string, Promise<HTMLCanvasElement>>();
    const fullResolution: SourceOf = (photo) => {
      let source = sources.get(photo.id);
      if (!source) {
        source = decode(photo.file).then((bitmap) => {
          try { return renderTransform(bitmap, photo.transform); } finally { bitmap.close(); }
        });
        sources.set(photo.id, source);
      }
      return source;
    };
    const size = canvasSize(snapshot);
    const image = (await renderCollage(snapshot, list, size, fullResolution))!;
    drawCaptions(image, snapshot.captions, frameSize(snapshot, size)[0]);
    const settings = { format: snapshot.format, layout: snapshot.layout, style: snapshot.style,
      ...(getScroll(snapshot.layout) ? { frames: frameCount(snapshot) } : {}) };
    const comment = JSON.stringify({ app: 'Emulsion', recipe: 'Collage', id: 'collage', settings });
    const jpeg = async (c: HTMLCanvasElement) => withExif(await canvasToJpeg(c), 'Emulsion', 'Collage', comment);
    const now = new Date(), name = collageFileName(snapshot, now);
    if (!slides) {
      download(await jpeg(image), name);
    } else {
      const [fw, fh] = getFormat(snapshot.format).size, horizontal = getScroll(snapshot.layout)!.axis === 'horizontal';
      const files = [];
      for (let i = 0; i < frameCount(snapshot); i++) {
        const slide = canvas(fw, fh);
        ctx2d(slide).drawImage(image, horizontal ? -i * fw : 0, horizontal ? 0 : -i * fh);
        files.push({ name: slideFileName(name, i), data: await jpeg(slide) });
      }
      download(await createZip(files, now), name.replace(/\.jpg$/, '_slides.zip'));
    }
  } catch (e) {
    host.banner(`Collage export failed: ${(e as Error).message}`);
  } finally {
    host.setBusy(false);
    host.closeProgress();
    sync();
  }
}

/** Forget the rendered collage (for example after photos were replaced). */
export function reset(replaced: boolean): void {
  if (replaced) { collage = { ...DEFAULT_COLLAGE }; selected = null; }
  result = null;
}

