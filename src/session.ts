/**
 * Editor state: photos, committed edits and the single active draft (port of session.py).
 * At most one tuning or crop draft exists, owned by (photo id, recipe id). Switching photo or film discards it.
 */

import { DEFAULT_TRANSFORM, normalizeTransform, type CropRect, type Transform } from './engine/geometry';
import type { Settings } from './engine/pipeline';
import { baseFilm, type Profile } from './presets';

export interface Photo {
  id: string;
  file: Blob;
  fileName: string;
  sourceSize: [number, number];
  /** Oriented source, scaled to at most THUMBNAIL_MAX_SIZE. */
  thumbnail: HTMLCanvasElement;
  recipe: Profile | null;
  customSettings: Settings;
  transform: Transform;
  frame: 'polaroid' | null;
  frameCaption: string;
  seed: number;
}

type Owner = string;
type Draft =
  | { kind: 'tuning'; owner: Owner; profile: Profile; settings: Settings }
  | { kind: 'crop'; owner: Owner; transform: Transform };

const ownerOf = (p: Photo): Owner => `${p.id}\u0000${p.recipe?.id ?? ''}`;

export interface Commands {
  selectColor: boolean; navigate: boolean; geometry: boolean; cropGeometry: boolean; advanced: boolean; adjust: boolean;
  compare: boolean; export: boolean; applyToAll: boolean; editDraft: boolean; cancelDraft: boolean; add: boolean;
}

/**
 * Which commands are available. hasColor: the photo has a film. edited: it shows anything other than its geometry
 * (a film or adjustments), so comparing with the original makes sense.
 */
export function editorCommands(o: { demo: boolean; busy: boolean; processing: boolean; session: Draft['kind'] | null;
  hasColor: boolean; edited: boolean; multiple: boolean }): Commands {
  const available = !o.busy;
  const editing = available && !o.demo && !o.processing;
  const resolved = editing && !o.session;
  return {
    selectColor: available,
    navigate: available,
    geometry: resolved,
    cropGeometry: editing && o.session === 'crop',
    advanced: editing && o.hasColor && (o.session === null || o.session === 'tuning'),
    adjust: editing && !o.session,
    compare: available && !o.session && o.edited,
    export: resolved,
    applyToAll: resolved && o.multiple,
    editDraft: editing && !!o.session,
    cancelDraft: available && !o.demo && !!o.session,
    add: available && !o.session,
  };
}

export class EditorSession {
  index = 0;
  private _draft: Draft | null = null;

  constructor(public photos: Photo[], public demo = false) {}

  get photo(): Photo { return this.photos[this.index]; }

  get draft(): Draft | null {
    return this._draft && this._draft.owner === ownerOf(this.photo) ? this._draft : null;
  }

  get sessionKind(): Draft['kind'] | null { return this.draft?.kind ?? null; }

  get profile(): Profile | null {
    const d = this.draft;
    return d?.kind === 'tuning' ? d.profile : this.photo.recipe;
  }

  get settings(): Settings {
    const d = this.draft;
    return d?.kind === 'tuning' ? d.settings : this.photo.customSettings;
  }

  get transform(): Transform {
    const d = this.draft;
    return d?.kind === 'crop' ? d.transform : this.photo.transform;
  }

  // -- navigation ------------------------------------------------------------------
  selectPhoto(index: number): void {
    if (index >= 0 && index < this.photos.length && index !== this.index) {
      this.index = index;
      this._draft = null;
    }
  }

  step(delta: number): void {
    if (this.photos.length > 1) this.selectPhoto((this.index + delta + this.photos.length) % this.photos.length);
  }

  addPhotos(photos: Photo[]): void {
    this.photos.push(...photos);
    this.selectPhoto(this.photos.length - photos.length);
  }

  // -- color -----------------------------------------------------------------------
  /** Choosing a film keeps geometry and adjustments, so films can be compared with the same edits. */
  selectFilm(film: string | null): void {
    this.photo.recipe = film ? baseFilm(film) : null;
    this._draft = null;
  }

  /** Adjust the photo directly (the Films panel), outside any draft. */
  adjust(settings: Settings): void {
    if (this.draft) return;
    this.photo.customSettings = { ...settings };
  }

  applyToAll(): number {
    const { recipe, customSettings, frame } = this.photo;
    for (const other of this.photos) {
      if (other === this.photo) continue;
      other.recipe = recipe && { ...recipe, settings: { ...recipe.settings } };
      other.customSettings = { ...customSettings };
      other.frame = frame;
    }
    return this.photos.length - 1;
  }

  // -- tuning draft ------------------------------------------------------------------
  openTuning(): void {
    const p = this.photo;
    if (p.recipe) this._draft = { kind: 'tuning', owner: ownerOf(p), profile: p.recipe, settings: { ...p.customSettings } };
  }

  selectDraftProfile(profile: Profile): void {
    const d = this.draft;
    if (d?.kind === 'tuning' && profile.filmSimulation === d.profile.filmSimulation) {
      // A recipe sets every camera setting; the black mist filter belongs to the lens, so it stays.
      const { blackMist } = d.settings;
      this._draft = { ...d, profile, settings: blackMist ? { blackMist } : {} };
    }
  }

  restoreDraftBase(): void {
    const d = this.draft;
    if (d?.kind === 'tuning') this.selectDraftProfile(baseFilm(d.profile.filmSimulation));
  }

  changeSettings(settings: Settings): void {
    const p = this.photo;
    if (!p.recipe) return;
    const d = this.draft;
    const base = d?.kind === 'tuning' ? d : { kind: 'tuning' as const, owner: ownerOf(p), profile: p.recipe, settings: {} };
    this._draft = { ...base, settings: { ...settings } };
  }

  // -- crop draft --------------------------------------------------------------------
  openCrop(): void {
    this._draft = { kind: 'crop', owner: ownerOf(this.photo), transform: this.photo.transform };
  }

  changeCrop(update: Partial<Transform>): void {
    const d = this.draft;
    if (d?.kind !== 'crop') return;
    let t = d.transform;
    if (update.cropRatio) {
      // A fixed ratio resets the free rectangle.
      const rect: CropRect = update.cropRatio === 'free' ? t.cropRect : { ...DEFAULT_TRANSFORM.cropRect };
      t = { ...t, cropRatio: update.cropRatio, cropRect: rect };
    }
    this._draft = { ...d, transform: normalizeTransform({ ...t, ...update }) };
  }

  private changeGeometry(update: Partial<Transform>): void {
    if (this.draft?.kind === 'crop') this.changeCrop(update);
    else this.photo.transform = { ...this.photo.transform, ...update };
  }

  rotate(clockwise = true): void {
    const turns = this.transform.quarterTurns;
    this.changeGeometry({ quarterTurns: ((turns + (clockwise ? 90 : 270)) % 360) as Transform['quarterTurns'] });
  }

  flip(): void {
    this.changeGeometry({ flipHorizontal: !this.transform.flipHorizontal });
  }

  // -- commit / cancel -----------------------------------------------------------------
  commit(): void {
    const d = this.draft;
    if (d?.kind === 'crop') this.photo.transform = d.transform;
    else if (d?.kind === 'tuning') {
      this.photo.recipe = d.profile;
      this.photo.customSettings = { ...d.settings };
    }
    this._draft = null;
  }

  cancel(): void { this._draft = null; }
}
