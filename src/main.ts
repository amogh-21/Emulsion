/** Editor controller (port of main_window.py): wires the session model to the DOM. */

import './style.css';
import { AdjustPanel } from './adjust-panel';
import * as collageUi from './collage-ui';
import { CROP_RATIOS, cropFraction, type CropRect, type Transform } from './engine/geometry';
import type { Settings } from './engine/pipeline';
import {
  batchArchiveName, batchReport, canvasToJpeg, createZip, download, photoFileName, uniqueName, withExif,
} from './exporter';
import { decode, loadPhotos } from './media';
import {
  BASE_FILMS, DEMO_PHOTOS, FILM_GROUPS, ORIGINAL_PROFILE, baseFilm, filmLabel, filmName, hasModifiedSettings, isBase,
  processingProfile, profileName, recipesForFilm, type Profile,
} from './presets';
import { processor } from './processor';
import { applyFrame, canvas, ctx2d, fit, renderTransform } from './render';
import { EditorSession, editorCommands, type Photo } from './session';

type Mode = 'films' | 'crop' | 'advanced' | 'collage';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const STRIP_SIZE = 168;
const MIN_FREE = 0.05;
/** While a slider is being dragged, previews render at this size so they keep up; full size on release. */
const INTERACTIVE_SIZE = 900;
/** Only show "Processing…" for renders slower than this, so it doesn't flicker during edits. */
const PROCESSING_DELAY_MS = 300;

let session: EditorSession | null = null;
let mode: Mode = 'films';
let advancedTab: 'recipes' | 'manual' = 'recipes';
let busy = false;
let processing = false;
let comparing = false;
let crop: { start: [number, number]; corner: string | null; offset: [number, number]; rect: CropRect } | null = null;
let preview: { key: string; colored: HTMLCanvasElement; original: HTMLCanvasElement } | null = null;
const geometryCache = new Map<string, { key: string; canvas: HTMLCanvasElement }>();
let renderQueued = false;
let rendering = false;
let renderPending = false;
let interacting = false;
let processingTimer = 0;
let exportCancelled = false;
let sidebar: AdjustPanel;
let manual: AdjustPanel;

// ==========================================================================================
// Rendering
// ==========================================================================================

function displayTransform(): Transform {
  const t = session!.transform;
  return mode === 'crop' ? { ...t, cropRatio: 'original' } : t;
}

function geometry(photo: Photo, t: Transform): HTMLCanvasElement {
  const key = `${photo.id}|${JSON.stringify(t)}`;
  let entry = geometryCache.get(photo.id);
  if (entry?.key !== key) {
    entry = { key, canvas: renderTransform(photo.thumbnail, t) };
    geometryCache.set(photo.id, entry);
  }
  return entry.canvas;
}

function scheduleRender(): void {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; void renderPreview(); });
}

/**
 * Render the preview: geometry, then film and adjustments in a worker, then the frame. One render runs at a time;
 * changes made meanwhile render as soon as it finishes, so dragging a slider keeps updating instead of starving.
 */
async function renderPreview(): Promise<void> {
  if (!session || mode === 'collage') return;
  if (rendering) { renderPending = true; return; }
  const photo = session.photo, settings = session.settings;
  const profile = processingProfile(session.profile, settings);
  const t = displayTransform();
  const frame = mode === 'crop' ? null : photo.frame;
  const small = interacting && !!profile;
  const key = JSON.stringify([photo.id, t, profile?.id, settings, frame, photo.frameCaption, small]);
  if (preview?.key === key) return;
  const scene = `${photo.id}|${mode}`;
  rendering = true;
  let base = geometry(photo, t);
  if (small) base = fit(base, INTERACTIVE_SIZE);
  let colored = base;
  if (profile) {
    clearTimeout(processingTimer);
    processingTimer = window.setTimeout(() => { processing = true; syncControls(); }, PROCESSING_DELAY_MS);
    try {
      colored = (await processor.process(base, profile, settings, photo.seed))!;
    } catch (error) {
      showBanner(`${profile === ORIGINAL_PROFILE ? 'Adjustments' : filmName(profile.filmSimulation)} could not be applied: ${(error as Error).message}`);
    }
    clearTimeout(processingTimer);
    processing = false;
  }
  rendering = false;
  // A slightly stale frame of the same photo is better than none while edits continue; another photo's is not.
  if (session && `${session.photo.id}|${mode}` === scene) {
    preview = { key, colored: applyFrame(colored, frame, photo.frameCaption), original: applyFrame(base, frame, photo.frameCaption) };
    draw();
  }
  syncControls();
  if (renderPending) { renderPending = false; void renderPreview(); }
}

function draw(): void {
  if (mode === 'collage') { collageUi.draw(); return; }
  if (!preview) return;
  const src = comparing ? preview.original : preview.colored;
  const target = $<HTMLCanvasElement>('preview');
  if (target.width !== src.width || target.height !== src.height) { target.width = src.width; target.height = src.height; }
  ctx2d(target).drawImage(src, 0, 0);
  layoutPhoto();
}

let stageAxis: 'horizontal' | 'vertical' | null = null;

/** Fit the photo in the stage, then place the crop frame. A collage scroll fits one frame and scrolls along the rest. */
function layoutPhoto(): void {
  $('photo').classList.toggle('collage-mode', mode === 'collage');
  const stage = $('stage'), box = $('photo'), target = $<HTMLCanvasElement>('preview');
  const axis = mode === 'collage' ? collageUi.scrollAxis() : null;
  if (axis !== stageAxis) {
    stageAxis = axis;
    stage.classList.toggle('scrolling', !!axis);
    if (axis) stage.dataset.axis = axis; else delete stage.dataset.axis;
    stage.scrollLeft = stage.scrollTop = 0;
  }
  const margin = 16;
  const sw = stage.clientWidth - margin * 2 - (session && session.photos.length > 1 && mode !== 'collage' ? 96 : 0);
  const sh = stage.clientHeight - margin * 2;
  const n = axis ? collageUi.frames() : 1;
  const fit = [target.width / (axis === 'horizontal' ? n : 1), target.height / (axis === 'vertical' ? n : 1)];
  const scale = Math.min(sw / fit[0], sh / fit[1]);
  const w = Math.max(1, target.width * scale), h = Math.max(1, target.height * scale);
  // Centered when it fits; otherwise from the margin, so the stage scrolls over the whole strip.
  const place = (size: number, room: number) => (size > room - margin * 2 ? margin : (room - size) / 2);
  Object.assign(box.style, {
    width: `${w}px`, height: `${h}px`, left: `${place(w, stage.clientWidth)}px`, top: `${place(h, stage.clientHeight)}px`,
  });
  const frame = $('crop-frame');
  const fraction = mode === 'crop' && session ? cropFraction(target.width, target.height, session.transform) : null;
  frame.hidden = !fraction;
  if (fraction) {
    Object.assign(frame.style, {
      left: `${fraction.x * w}px`, top: `${fraction.y * h}px`, width: `${fraction.width * w}px`, height: `${fraction.height * h}px`,
    });
    frame.classList.toggle('free', session!.transform.cropRatio === 'free');
  }
}

// -- film strips ----------------------------------------------------------------------------

let stripKey = '';
let stripGeometry = '';
let stripTimer = 0;
const stripTokens = new Map<string, number>();

function buildStrip(container: HTMLElement, profiles: (Profile | null)[], onSelect: (p: Profile | null) => void): void {
  container.replaceChildren(...profiles.map((profile) => {
    const button = document.createElement('button');
    button.className = 'film';
    button.dataset.id = profile?.id ?? 'original';
    button.title = profile ? profileName(profile) : 'Original';
    const label = !profile ? 'Original' : isBase(profile) ? filmLabel(profile.filmSimulation) : profile.name;
    button.append(canvas(1, 1), Object.assign(document.createElement('span'), { textContent: label }));
    button.addEventListener('click', () => onSelect(profile));
    return button;
  }));
}

/** Render each strip item's swatch from the current photo with the given adjustments; the latest paint per slot wins. */
function paintStrip(container: HTMLElement, profiles: (Profile | null)[], settings: Settings): void {
  if (!session) return;
  const photo = session.photo;
  const small = fit(geometry(photo, photo.transform), STRIP_SIZE);
  const buttons = [...container.querySelectorAll<HTMLButtonElement>('.film')];
  profiles.forEach((profile, i) => {
    const slot = `${container.id}-${i}`, token = (stripTokens.get(slot) ?? 0) + 1;
    stripTokens.set(slot, token);
    const show = (c: HTMLCanvasElement) => {
      if (stripTokens.get(slot) !== token) return;
      const old = buttons[i].querySelector('canvas')!;
      old.width = c.width; old.height = c.height;
      ctx2d(old).drawImage(c, 0, 0);
    };
    const use = processingProfile(profile, settings);
    if (!use) show(small);
    else void processor.process(small, use, settings, photo.seed).then((c) => c && show(c)).catch(() => {});
  });
}

const FILM_PROFILES: (Profile | null)[] = [null, ...BASE_FILMS];
let shownFilm = '';

/** Original, then each maker's films under its name. */
function buildFilmStrip(onSelect: (p: Profile | null) => void): void {
  const strip = $('dock-films');
  buildStrip(strip, FILM_PROFILES, onSelect);
  for (const { maker, films } of FILM_GROUPS) {
    strip.querySelector(`[data-id="base-${films[0]}"]`)?.before(
      Object.assign(document.createElement('span'), { className: 'strip-label', textContent: maker }));
  }
}

let advancedFilm = '';
let advancedProfiles: Profile[] = [];

/** Film swatches show the photo's adjustments; geometry changes repaint at once, adjustment changes after a pause. */
function refreshStrips(): void {
  if (!session) return;
  const photo = session.photo;
  const geometryKey = JSON.stringify([photo.id, photo.transform]);
  const key = JSON.stringify([geometryKey, photo.customSettings]);
  if (key !== stripKey) {
    const immediate = geometryKey !== stripGeometry;
    stripKey = key;
    stripGeometry = geometryKey;
    clearTimeout(stripTimer);
    const paint = () => { if (session) paintStrip($('dock-films'), FILM_PROFILES, session.photo.customSettings); };
    if (immediate) paint(); else stripTimer = window.setTimeout(paint, 150);
    if (immediate) advancedFilm = '';
  }
  if (mode === 'advanced' && session.profile && advancedFilm !== session.profile.filmSimulation) {
    advancedFilm = session.profile.filmSimulation;
    advancedProfiles = [baseFilm(advancedFilm), ...recipesForFilm(advancedFilm)];
    buildStrip($('adv-recipes'), advancedProfiles, (p) => p && (session!.selectDraftProfile(p), update()));
    if (advancedProfiles.length === 1) {
      $('adv-recipes').append(Object.assign(document.createElement('p'), {
        className: 'strip-note muted', textContent: 'No recipes for this look yet. Fine-tune it in Manual.',
      }));
    }
    // Recipes replace every camera setting, so their swatches show only the lens filter on top.
    const { blackMist } = session.settings;
    paintStrip($('adv-recipes'), advancedProfiles, blackMist ? { blackMist } : {});
  }
}

// ==========================================================================================
// Controls
// ==========================================================================================

function setPressed(el: Element, on: boolean): void { el.setAttribute('aria-pressed', String(on)); }

function syncControls(): void {
  const s = session;
  const loaded = !!s && !busy;
  const kind = s?.sessionKind ?? null;
  if (s && (mode === 'crop' || mode === 'advanced') && kind === null) mode = 'films'; // the draft was discarded (photo or film switched)
  const demo = !!s?.demo;
  const collage = mode === 'collage';
  // A preview in progress never blocks editing: renders queue up, and exports start from the source file.
  const cmd = editorCommands({
    demo: !!s?.demo, busy: busy || !s, processing: false, session: kind, hasColor: !!s?.photo.recipe,
    edited: !!s && !!processingProfile(s.profile, s.settings), multiple: (s?.photos.length ?? 0) > 1,
  });

  document.querySelectorAll<HTMLButtonElement>('.topbar .mode').forEach((b) => {
    const m = b.dataset.mode as Mode;
    setPressed(b, m === mode);
    b.disabled = m === 'films' ? !loaded || (kind !== null && m !== mode)
      : m === 'collage' ? !loaded || demo || (kind !== null && m !== mode)
      : m === 'crop' ? !(cmd.geometry || mode === 'crop')
        : !(cmd.advanced || mode === 'advanced');
  });
  $('upload').hidden = !demo;
  $('add').hidden = demo;
  $<HTMLButtonElement>('add').disabled = !cmd.add;
  $('crop-cancel').hidden = $('crop-done').hidden = mode !== 'crop';
  $<HTMLButtonElement>('crop-done').disabled = !cmd.editDraft;
  for (const id of ['apply-all', 'export-all', 'export']) $(id).hidden = demo || mode === 'crop' || collage;
  $('export-collage').hidden = !collage;
  $<HTMLButtonElement>('export-collage').disabled = busy || !collageUi.ready();
  $('export-collage').textContent = collage && collageUi.isScroll() ? 'Export scroll' : 'Export collage';
  $('export-slides').hidden = !collage || !collageUi.isScroll();
  $<HTMLButtonElement>('export-slides').disabled = busy || !collageUi.ready();
  $<HTMLButtonElement>('apply-all').disabled = !cmd.applyToAll;
  $<HTMLButtonElement>('export-all').disabled = !cmd.export || (s?.photos.length ?? 0) < 2;
  $<HTMLButtonElement>('export').disabled = !cmd.export;

  const polaroid = $<HTMLButtonElement>('polaroid'), caption = $<HTMLInputElement>('caption');
  polaroid.disabled = demo || !loaded || kind !== null;
  polaroid.hidden = collage;
  setPressed(polaroid, s?.photo.frame === 'polaroid');
  caption.hidden = collage || s?.photo.frame !== 'polaroid';
  if (s && document.activeElement !== caption) caption.value = s.photo.frameCaption;

  $<HTMLButtonElement>('prev').hidden = $<HTMLButtonElement>('next').hidden = !s || s.photos.length < 2 || collage;
  $<HTMLButtonElement>('prev').disabled = $<HTMLButtonElement>('next').disabled = !cmd.navigate;
  $('processing').hidden = collage ? collageUi.ready() : !processing;
  $<HTMLButtonElement>('compare').hidden = collage || (!cmd.compare && !comparing);
  $('compare').classList.toggle('active', comparing);

  const applied = $('applied');
  if (s && collage) applied.textContent = collageUi.label();
  else if (s) {
    const edited = hasModifiedSettings(s.profile ?? ORIGINAL_PROFILE, s.settings);
    applied.textContent = comparing ? 'Original' : `${profileName(s.profile)}${edited ? ' · Edited' : ''}`;
  }

  // The Films sidebar edits the committed photo directly.
  const adjusting = !!s && mode === 'films';
  $('adjust').hidden = !adjusting;
  if (s && adjusting) {
    sidebar.set(s.profile ?? ORIGINAL_PROFILE, s.settings, cmd.adjust);
    $('adjust-profile').textContent = profileName(s.profile);
    $('adjust-hint').hidden = !s.demo;
    $<HTMLButtonElement>('adjust-reset').disabled = !cmd.adjust || !Object.keys(s.settings).length;
  }

  $('dock-films').hidden = mode !== 'films';
  $('dock-crop').hidden = mode !== 'crop';
  $('dock-advanced').hidden = mode !== 'advanced';
  $('dock-collage').hidden = !collage;
  const film = s?.photo.recipe ? `base-${s.photo.recipe.filmSimulation}` : 'original';
  document.querySelectorAll<HTMLButtonElement>('#dock-films .film').forEach((b) => {
    setPressed(b, b.dataset.id === film);
    b.disabled = !cmd.selectColor;
  });
  // Another photo's film may sit further along the strip.
  if (film !== shownFilm && mode === 'films') {
    shownFilm = film;
    $('dock-films').querySelector(`[data-id="${film}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  if (s && mode === 'crop') syncCrop(s.transform, cmd.cropGeometry);
  if (s && mode === 'advanced' && s.profile) syncAdvanced(s.profile, s.settings);
  layoutPhoto();
}

function update(): void {
  syncControls();
  refreshStrips();
  if (mode === 'collage') collageUi.sync();
  else scheduleRender();
}

// -- crop panel -----------------------------------------------------------------------------

function buildCropPanel(): void {
  $('ratios').replaceChildren(...CROP_RATIOS.map(([value, label]) => {
    const b = Object.assign(document.createElement('button'), { className: 'segment', textContent: label });
    b.dataset.ratio = value;
    b.addEventListener('click', () => changeCrop({ cropRatio: value }));
    return b;
  }));
  $('angle').addEventListener('input', (e) => changeCrop({ fineAngle: +(e.target as HTMLInputElement).value }));
  $('zoom').addEventListener('input', (e) => changeCrop({ cropScale: +(e.target as HTMLInputElement).value }));
  $('angle-reset').addEventListener('click', () => changeCrop({ fineAngle: 0 }));
  $('rotate').addEventListener('click', () => rotate(true));
  $('flip').addEventListener('click', flip);
}

function syncCrop(t: Transform, enabled: boolean): void {
  document.querySelectorAll<HTMLButtonElement>('#ratios button').forEach((b) => setPressed(b, b.dataset.ratio === t.cropRatio));
  $<HTMLInputElement>('angle').value = String(t.fineAngle);
  $<HTMLInputElement>('zoom').value = String(t.cropScale);
  $('angle-value').textContent = `${t.fineAngle.toFixed(1)}°`;
  $('zoom-value').textContent = `${t.cropScale.toFixed(2)}×`;
  $<HTMLButtonElement>('rotate').disabled = $<HTMLButtonElement>('flip').disabled = !enabled;
}

function changeCrop(update_: Partial<Transform>): void {
  session?.changeCrop(update_);
  update();
}

// -- advanced panel -------------------------------------------------------------------------

function syncAdvanced(profile: Profile, c: Settings): void {
  $('adv-film').textContent = filmName(profile.filmSimulation);
  $('adv-recipe').textContent = isBase(profile) ? '' : profile.name;
  document.querySelectorAll<HTMLButtonElement>('.advanced .mode').forEach((b) => setPressed(b, b.dataset.tab === advancedTab));
  $('adv-recipes').hidden = advancedTab !== 'recipes';
  $('adv-manual').hidden = advancedTab !== 'manual';
  document.querySelectorAll<HTMLButtonElement>('#adv-recipes .film').forEach((b) => setPressed(b, b.dataset.id === profile.id));
  manual.set(profile, c, true);
  const committed = session!.photo;
  $<HTMLButtonElement>('adv-apply').disabled = profile.id === committed.recipe?.id
    && JSON.stringify(c) === JSON.stringify(committed.customSettings);
}

// ==========================================================================================
// Actions
// ==========================================================================================

function setMode(next: Mode): void {
  if (!session || next === mode) return;
  if (mode === 'collage') collageUi.leave();
  if (mode !== 'films') session.cancel();
  if (next === 'collage') session.cancel();
  if (next === 'crop') session.openCrop();
  if (next === 'advanced') { session.openTuning(); advancedTab = 'recipes'; advancedFilm = ''; }
  mode = next;
  preview = null;
  update();
}

function closeDraft(apply: boolean): void {
  if (!session || mode === 'films') return;
  if (apply) session.commit(); else session.cancel();
  mode = 'films';
  update();
}

function navigate(delta: number): void {
  if (!session || busy) return;
  session.step(delta);
  mode = 'films';
  update();
}

function rotate(clockwise: boolean): void {
  if (!session || session.demo || session.sessionKind === 'tuning') return;
  session.rotate(clockwise);
  update();
}

function flip(): void {
  if (!session || session.demo || session.sessionKind === 'tuning') return;
  session.flip();
  update();
}

function setComparing(on: boolean): void {
  if (comparing === on) return;
  if (on && (!session || !processingProfile(session.profile, session.settings) || mode !== 'films')) return;
  comparing = on;
  draw();
  syncControls();
}

function showBanner(text: string, info = false): void {
  const banner = $('banner');
  banner.querySelector('span')!.textContent = text;
  banner.classList.toggle('info', info);
  banner.hidden = false;
}

function setStatus(text: string | null): void {
  $('status').textContent = text ?? '';
  $('status').hidden = !text;
  $('photo').hidden = !!text;
}

async function openFiles(files: File[]): Promise<void> {
  if (!files.length || busy) return;
  const replacing = !session || session.demo;
  busy = true;
  syncControls();
  try {
    const photos = await loadPhotos(files.map((f) => ({ blob: f, name: f.name })), replacing ? [] : session!.photos);
    collageUi.reset(replacing);
    if (mode === 'collage') collageUi.leave();
    if (replacing) session = new EditorSession(photos);
    else session!.addPhotos(photos);
    mode = 'films';
    $('banner').hidden = true;
  } catch (error) {
    showBanner(`${(error as Error).message} Your current photos were kept.`);
  } finally {
    busy = false;
    stripKey = '';
    update();
  }
}

/** Full-resolution render: decode the source, then geometry, color, and the frame. */
async function renderFull(photo: Photo): Promise<{ name: string; blob: Blob }> {
  const bitmap = await decode(photo.file);
  let pixels: HTMLCanvasElement;
  try { pixels = renderTransform(bitmap, photo.transform); } finally { bitmap.close(); }
  const profile = processingProfile(photo.recipe, photo.customSettings);
  if (profile) pixels = (await processor.process(pixels, profile, photo.customSettings, photo.seed))!;
  const framed = applyFrame(pixels, photo.frame, photo.frameCaption);
  const recipeId = photo.recipe?.id ?? 'original', recipeName = photo.recipe?.name ?? 'Original';
  const settings = { ...(photo.recipe?.settings ?? {}), ...photo.customSettings };
  const comment = JSON.stringify({ app: 'Emulsion', recipe: recipeName, id: recipeId, settings });
  const blob = await withExif(await canvasToJpeg(framed), 'Emulsion', recipeName, comment);
  return { name: photoFileName(photo.fileName, recipeId), blob };
}

async function exportCurrent(): Promise<void> {
  if (!session || busy || $<HTMLButtonElement>('export').disabled) return;
  busy = true;
  syncControls();
  showProgress('Exporting…', 0, 1, session.photo.fileName, false);
  try {
    const { name, blob } = await renderFull(session.photo);
    download(blob, name);
  } catch (error) {
    showBanner(`Export failed: ${(error as Error).message}`);
  } finally {
    busy = false;
    $<HTMLDialogElement>('progress-dialog').close();
    syncControls();
  }
}

async function exportAll(): Promise<void> {
  if (!session || busy) return;
  busy = true;
  exportCancelled = false;
  syncControls();
  const photos = [...session.photos], used = new Set<string>(), files: { name: string; data: Blob | string }[] = [];
  const errors: [string, string][] = [];
  try {
    for (const [i, photo] of photos.entries()) {
      if (exportCancelled) return;
      showProgress('Exporting all photos…', i, photos.length, photo.fileName, true);
      try {
        const { name, blob } = await renderFull(photo);
        files.push({ name: uniqueName(name, used), data: blob });
      } catch (error) {
        errors.push([photo.fileName, (error as Error).message || 'Unknown export error']);
      }
    }
    if (exportCancelled) return;
    if (!files.length) throw new Error(`No photos were exported. ${errors.map(([n, r]) => `${n}: ${r}`).join('; ')}`);
    if (errors.length) files.push({ name: 'export-report.txt', data: batchReport(files.length, errors) });
    const now = new Date();
    download(await createZip(files, now), batchArchiveName(now));
    if (errors.length) showBanner(`${errors.length} photo(s) failed; see export-report.txt in the ZIP.`);
  } catch (error) {
    showBanner((error as Error).message);
  } finally {
    busy = false;
    $<HTMLDialogElement>('progress-dialog').close();
    syncControls();
  }
}

function showProgress(title: string, done: number, total: number, text: string, cancellable: boolean): void {
  const dialog = $<HTMLDialogElement>('progress-dialog');
  $('progress-title').textContent = title;
  Object.assign($<HTMLProgressElement>('progress-bar'), { value: done, max: total });
  $('progress-text').textContent = total > 1 ? `${done + 1} of ${total}: ${text}` : text;
  $('progress-cancel').hidden = !cancellable;
  if (!dialog.open) dialog.showModal();
}

function applyToAll(): void {
  if (!session) return;
  const n = session.applyToAll();
  const edited = Object.keys(session.photo.customSettings).length ? ' and its adjustments' : '';
  showBanner(`Applied ${profileName(session.photo.recipe)}${edited} to ${n} other photo${n === 1 ? '' : 's'}.`, true);
  update();
}

// ==========================================================================================
// Crop interaction
// ==========================================================================================

function cropPointerDown(event: PointerEvent): void {
  if (!session || mode !== 'crop') return;
  const target = event.target as HTMLElement;
  const frame = $('crop-frame');
  if (!frame.contains(target)) return;
  const t = session.transform;
  crop = { start: [event.clientX, event.clientY], corner: target.dataset.corner ?? null, offset: t.cropOffset, rect: t.cropRect };
  frame.classList.add('dragging');
  frame.setPointerCapture(event.pointerId);
  event.preventDefault();
}

function cropPointerMove(event: PointerEvent): void {
  if (!crop || !session) return;
  const box = $('photo').getBoundingClientRect(), target = $<HTMLCanvasElement>('preview');
  const dx = (event.clientX - crop.start[0]) / box.width, dy = (event.clientY - crop.start[1]) / box.height;
  const t = session.transform;
  if (t.cropRatio === 'free') {
    changeCrop({ cropRect: draggedRect(crop.rect, crop.corner, dx, dy) });
  } else {
    const f = cropFraction(target.width, target.height, t);
    if (!f) return;
    const [ox, oy] = crop.offset;
    changeCrop({ cropOffset: [f.width < 1 ? ox + dx / (1 - f.width) : ox, f.height < 1 ? oy + dy / (1 - f.height) : oy] });
  }
}

function cropPointerUp(): void {
  crop = null;
  $('crop-frame').classList.remove('dragging');
}

function draggedRect(start: CropRect, corner: string | null, dx: number, dy: number): CropRect {
  if (!corner) {
    return { ...start, x: Math.min(Math.max(0, start.x + dx), 1 - start.width), y: Math.min(Math.max(0, start.y + dy), 1 - start.height) };
  }
  let left = start.x, top = start.y, right = start.x + start.width, bottom = start.y + start.height;
  if (corner.includes('l')) left = Math.min(Math.max(0, left + dx), right - MIN_FREE);
  if (corner.includes('r')) right = Math.max(Math.min(1, right + dx), left + MIN_FREE);
  if (corner.includes('t')) top = Math.min(Math.max(0, top + dy), bottom - MIN_FREE);
  if (corner.includes('b')) bottom = Math.max(Math.min(1, bottom + dy), top + MIN_FREE);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// ==========================================================================================
// Wiring
// ==========================================================================================

function wire(): void {
  const input = $<HTMLInputElement>('file-input');
  input.addEventListener('change', () => { void openFiles([...(input.files ?? [])]); input.value = ''; });
  $('upload').addEventListener('click', () => input.click());
  $('add').addEventListener('click', () => input.click());
  $('help').addEventListener('click', () => $<HTMLDialogElement>('help-dialog').showModal());
  $('banner').querySelector('button')!.addEventListener('click', () => { $('banner').hidden = true; });
  $('progress-cancel').addEventListener('click', () => { exportCancelled = true; });

  document.querySelectorAll<HTMLButtonElement>('.topbar .mode').forEach((b) =>
    b.addEventListener('click', () => setMode(b.dataset.mode as Mode)));
  document.querySelectorAll<HTMLButtonElement>('.advanced .mode').forEach((b) =>
    b.addEventListener('click', () => { advancedTab = b.dataset.tab as typeof advancedTab; syncControls(); }));
  $('crop-cancel').addEventListener('click', () => closeDraft(false));
  $('crop-done').addEventListener('click', () => closeDraft(true));
  $('adv-cancel').addEventListener('click', () => closeDraft(false));
  $('adv-apply').addEventListener('click', () => closeDraft(true));
  $('apply-all').addEventListener('click', applyToAll);
  $('export').addEventListener('click', () => void exportCurrent());
  $('export-all').addEventListener('click', () => void exportAll());
  $('prev').addEventListener('click', () => navigate(-1));
  $('next').addEventListener('click', () => navigate(1));

  $('polaroid').addEventListener('click', () => {
    if (!session) return;
    session.photo.frame = session.photo.frame ? null : 'polaroid';
    update();
  });
  $('caption').addEventListener('input', (e) => {
    if (!session) return;
    session.photo.frameCaption = (e.target as HTMLInputElement).value;
    scheduleRender();
  });

  buildFilmStrip((p) => {
    if (!session) return;
    session.selectFilm(p?.filmSimulation ?? null);
    mode = 'films';
    update();
  });
  buildCropPanel();
  sidebar = new AdjustPanel($('adjust-controls'), (settings) => {
    if (!session || session.demo) return;
    session.adjust(settings);
    update();
  });
  manual = new AdjustPanel($('adv-manual'), (settings) => { session?.changeSettings(settings); update(); });
  $('adjust-reset').addEventListener('click', () => {
    if (!session) return;
    session.adjust({});
    update();
  });
  // Previews drop to a lower resolution while a slider is held, then render sharp on release.
  document.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).matches('.adjust input[type="range"]')) interacting = true;
  });
  window.addEventListener('pointerup', () => {
    if (!interacting) return;
    interacting = false;
    scheduleRender();
  });

  const compare = $('compare');
  compare.addEventListener('pointerdown', () => setComparing(true));
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) compare.addEventListener(type, () => setComparing(false));
  const photo = $('photo');
  photo.addEventListener('pointerdown', (e) => {
    if (mode === 'crop') cropPointerDown(e);
    else if (mode === 'collage') return;
    else if (e.target === $('preview')) setComparing(true);
  });
  window.addEventListener('pointermove', cropPointerMove);
  window.addEventListener('pointerup', () => { cropPointerUp(); setComparing(false); });
  $('stage').addEventListener('wheel', (e) => {
    if (mode !== 'crop' || !session) return;
    e.preventDefault();
    const scale = Math.min(3, Math.max(1, Math.round((session.transform.cropScale - e.deltaY / 1000) * 100) / 100));
    changeCrop({ cropScale: scale });
  }, { passive: false });

  new ResizeObserver(layoutPhoto).observe($('stage'));

  // Drag and drop photos anywhere.
  let depth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; $('drop').hidden = false; } });
  window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').hidden = true; } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    $('drop').hidden = true;
    void openFiles([...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(f.name)));
  });

  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', (e) => { if (e.key === ' ') setComparing(false); });
}

function onKey(e: KeyboardEvent): void {
  if (!session || document.querySelector('dialog[open]')) return;
  const target = e.target as HTMLElement;
  const typing = target.matches('input[type="text"], textarea, select');
  // Sliders and buttons use arrows and Space themselves; Enter and Escape still apply or cancel a draft.
  const control = typing || target.matches('input');
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void (mode === 'collage' ? collageUi.exportCollage() : exportCurrent());
    return;
  }
  if (mode === 'collage') {
    if (collageUi.onKey(e, control)) e.preventDefault();
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (control && e.key !== 'Enter' && e.key !== 'Escape') return;
  const editable = !session.demo && !busy;
  switch (e.key) {
    case 'ArrowLeft': navigate(-1); break;
    case 'ArrowRight': navigate(1); break;
    case ' ': e.preventDefault(); if (!e.repeat) setComparing(true); break;
    case 'Enter': if (mode !== 'films') closeDraft(true); break;
    case 'Escape': if (mode !== 'films') closeDraft(false); break;
    case 'r': case 'R': rotate(!e.shiftKey); break;
    case 'f': case 'F': flip(); break;
    case 'c': case 'C': if (editable && mode === 'films') setMode('crop'); break;
    case 't': case 'T': case 'p': case 'P':
      if (mode === 'advanced') closeDraft(false);
      else if (editable && mode === 'films' && session.photo.recipe) setMode('advanced');
      break;
    default: return;
  }
}

async function startDemo(): Promise<void> {
  setStatus('Loading demo photos…');
  try {
    const files = await Promise.all(DEMO_PHOTOS.map(async ({ name, url }) => ({ blob: await (await fetch(url)).blob(), name })));
    session = new EditorSession(await loadPhotos(files), true);
    session.selectFilm('classic-chrome');
    showBanner('Demo mode: try films and hold Original to compare. Upload your own photos to crop, fine-tune and export.', true);
  } catch (error) {
    showBanner(`Could not load the demo photos: ${(error as Error).message}`);
  }
  setStatus(null);
  update();
}

wire();
collageUi.init({
  session: () => session,
  active: () => mode === 'collage',
  busy: () => busy,
  setBusy: (on) => { busy = on; syncControls(); },
  geometry: (photo) => geometry(photo, photo.transform),
  refresh: syncControls,
  layout: layoutPhoto,
  banner: (text) => showBanner(text),
  progress: (title, text) => showProgress(title, 0, 1, text, false),
  closeProgress: () => $<HTMLDialogElement>('progress-dialog').close(),
});
syncControls();
void startDemo();
