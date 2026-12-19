/** Editing rules for the Films panel: direct adjustments, films keep them, recipes keep the lens filter. */

import { describe, expect, it } from 'vitest';
import { DEFAULT_TRANSFORM } from '../src/engine/geometry';
import { ORIGINAL_PROFILE, baseFilm, processingProfile, recipesForFilm } from '../src/presets';
import { EditorSession, editorCommands, type Photo } from '../src/session';

const photo = (id: string): Photo => ({
  id, file: new Blob(), fileName: `${id}.jpg`, sourceSize: [400, 300], thumbnail: null as unknown as HTMLCanvasElement,
  recipe: null, customSettings: {}, transform: DEFAULT_TRANSFORM, frame: null, frameCaption: '', seed: 1,
});

describe('adjusting photos in the Films panel', () => {
  it('commits adjustments directly and keeps them when switching films', () => {
    const s = new EditorSession([photo('a'), photo('b')]);
    s.selectFilm('velvia');
    s.adjust({ highlight: -1, blackMist: '1/4' });
    expect(s.photo.customSettings).toEqual({ highlight: -1, blackMist: '1/4' });
    s.selectFilm('acros');
    expect(s.photo.recipe?.id).toBe('base-acros');
    expect(s.photo.customSettings).toEqual({ highlight: -1, blackMist: '1/4' });
    s.selectFilm(null);
    expect(s.photo.customSettings).toEqual({ highlight: -1, blackMist: '1/4' });
  });

  it('does not adjust underneath an open crop or Advanced draft', () => {
    const s = new EditorSession([photo('a')]);
    s.selectFilm('provia');
    s.openCrop();
    s.adjust({ color: 2 });
    expect(s.photo.customSettings).toEqual({});
  });

  it('keeps the black mist filter when a recipe replaces the camera settings', () => {
    const s = new EditorSession([photo('a')]);
    s.selectFilm('classic-chrome');
    s.adjust({ color: 3, blackMist: '1/2' });
    s.openTuning();
    s.selectDraftProfile(recipesForFilm('classic-chrome')[0]);
    s.commit();
    expect(s.photo.recipe?.id).toBe(recipesForFilm('classic-chrome')[0].id);
    expect(s.photo.customSettings).toEqual({ blackMist: '1/2' });
  });

  it('processes Original only when it has real adjustments', () => {
    expect(processingProfile(null, {})).toBeNull();
    expect(processingProfile(null, { highlight: 0, blackMist: 'off' })).toBeNull();
    expect(processingProfile(null, { blackMist: '1/8' })).toBe(ORIGINAL_PROFILE);
    expect(processingProfile(baseFilm('astia'), {})?.id).toBe('base-astia');
  });

  it('offers adjusting only for your own photos with no draft open', () => {
    const base = { busy: false, processing: false, session: null, hasColor: false, edited: false, multiple: false };
    expect(editorCommands({ ...base, demo: false }).adjust).toBe(true);
    expect(editorCommands({ ...base, demo: true }).adjust).toBe(false);
    expect(editorCommands({ ...base, demo: false, session: 'crop' }).adjust).toBe(false);
    expect(editorCommands({ ...base, demo: false, edited: true }).compare).toBe(true);
  });
});
