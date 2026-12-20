# Emulsion

Film looks for your photos, in the browser. Pick one of ten Fujifilm-inspired films or twelve Leica looks, fine-tune
it, crop, add a Polaroid frame, build a collage and export. Everything runs on your device: photos are decoded, edited
and exported in the browser and are never uploaded.

**Use it at https://amogh-21.github.io/Emulsion/**

## Run it locally

Requires Node 20 or newer. In this folder, run:

```bash
npm install
npm run dev
```

Then open the address it prints, usually http://localhost:5173.

Other commands:

- `npm test` runs the tests.
- `npm run build` builds the static site into `dist/`.
- `npm run preview` serves that build locally.

## Deploy

The site is a folder of static files with relative paths, so any static host works, including from a subfolder.

- **GitHub Pages:** `.github/workflows/deploy.yml` tests, builds and deploys the site on every push to `main`. To turn
  it on, open the repository's **Settings → Pages** and set **Source** to **GitHub Actions**. The site is then served
  at `https://<user>.github.io/<repo>/`.
- **Anywhere else:** run `npm run build` and upload the contents of `dist/`, for example to Netlify, Cloudflare Pages,
  S3 or any web server.

## Features

- Original, ten Fujifilm-inspired films (Provia, Velvia, Astia, Pro 400H, Superia, Acros, Neopan, Eterna, Classic
  Chrome and Classic Neg) and twelve Leica looks. Demo mode has three sample photos; hold **Original** or Space to
  compare.
- **Adjust** panel beside the photo in Films mode, applied live with no Apply step:
  - Black Mist filter (Off, 1/8, 1/4, 1/2, 1), Dynamic Range, Highlight and Shadow.
  - Color, Color Chrome and Color Chrome FX Blue.
  - White Balance (presets or 2500–10000 K, plus a red/blue shift), Clarity, Sharpness and Grain.
  - ↺ or a double-click resets one control, and **Reset all** clears them. Adjustments work on Original too, and the
    film swatches preview them.
- **Advanced:** 100 recipes, plus Manual controls (the same set as the Adjust panel), with Apply and Cancel.
- **Crop:** Original, Free, 9:16, 3:4, 1:1, 4:3 or 16:9. Drag to position, use the corner handles in Free mode, and
  zoom with the slider or by scrolling. Fine angle ±45°, quarter turns and flip.
- **Polaroid frame** with a handwritten caption.
- **Export:** JPEG at quality 95 with the recipe in its EXIF metadata. **Export all** downloads a ZIP, with
  `export-report.txt` if any photo fails.
- **Collage:**
  - Formats: Post (1080×1080), Portrait (1080×1350) and Story (1080×1920).
  - 13 layouts: Single, Split, Stack, Left feature, Top feature, Triptych, Rows, Grid 4, Strip, Column, Mosaic,
    Grid 6 and Grid 9.
  - 7 styles: Clean, Seamless, Rounded, Instant, Film, Midnight, and Notebook with spiral rings.
  - Spacing and shuffle. Drag to pan a photo, scroll to zoom, and click a cell to pick its photo.
  - Draggable text captions with font, size and color.
  - **Scrolls:** stitch 2–10 photos side by side (Scroll ↔) or top to bottom (Scroll ↓), one format-sized frame per
    photo, with any style. The stage scrolls along the strip; pinch or ⌘/Ctrl+scroll zooms a photo. **Export scroll**
    saves one long JPEG; **Export slides** saves a ZIP with one JPEG per frame, to post as a carousel that swipes
    across the strip.
- Apply to all, drag-and-drop loading, and keyboard shortcuts (press **?** in the app). Up to 20 photos at a time,
  each up to 25 MB and 64 megapixels.

Good to know:

- Choosing a film keeps your adjustments, so you can compare films with the same edits. Choosing a recipe in Advanced
  replaces the camera settings but keeps Black Mist, since that is a lens filter.
- Black Mist works like the lens filter: highlights bloom into a soft halo and contrast eases, while shadows stay
  deep. It is applied first and scales with the image, so previews match the export.
- Grain is seeded per photo, so it stays put between preview updates.
- Browsers can't list every installed font, so the caption font menu offers suggested faces that are installed, plus
  generic Sans serif, Serif, Monospace and Handwriting.
- Very large photos are limited by the browser's maximum canvas size, about 16 MP in Safari on iPhone and iPad.

## Leica looks

The twelve Leica looks follow the Fujifilm films in the strip, under a Leica heading:

- Leica Looks: Classic, Contemporary, Eternal, Chrome, Teal, Silver and Brass, and the toned black-and-white
  Selenium, Sepia and Blue (cyanotype).
- The cameras' black-and-white film styles: B&W Natural and B&W High Contrast.

They are approximations built from Leica's published description of each look, such as Eternal's "striking contrast
and bold saturation" with a magenta tint. They aren't built from Leica's own profiles, which aren't public. Leica
doesn't say whether Silver is black and white, so here it is a muted, cool color look.

Each look is a few parameters in `src/leica.ts`: a tone curve, saturation, hue shifts and tints in Oklab. The first
time a look is used, it is baked into a 3D LUT. It then runs through the same path as the Fujifilm films, so it works
with every adjustment, crop, frame, export and collage. The looks have no recipes; fine-tune them in Advanced → Manual.

## Layout

```
assets/          films (simulations/, with their HaldCLUT LUTs), recipes/, recipe-order.json and the demo/ photos
public/          the icon
src/
  engine/        pipeline.ts (color), mist.ts (black mist), look.ts (parametric looks), haldclut.ts, geometry.ts:
                 pure TypeScript, no DOM
  leica.ts       the Leica looks' parameters
  presets.ts     films, recipes and their names
  adjust-panel.ts  the adjustment controls, shared by the Films sidebar and Advanced Manual
  worker.ts      runs the pipeline in Web Workers; processor.ts is the pool (latest-wins for previews)
  render.ts      canvas geometry and the Polaroid frame
  session.ts     editor state: committed edits and the single crop/tuning draft
  media.ts       loading and selection limits
  exporter.ts    JPEG + EXIF, ZIP
  collage-model.ts  formats, layouts, styles and geometry (pure); collage-render.ts draws; collage-ui.ts is the mode
  main.ts        UI controller
test/
  parity.test.ts   every film and recipe renders exactly as when it was checked against the original Photochrome
                   engine's reference images (each within ±1); fingerprints are in __snapshots__
  look.test.ts     the Leica looks: the LUT matches the look, gradients stay smooth, grays and hues keep their
                   order, black and white depends only on gray, and each look's tint
  mist.test.ts     black mist: even areas unchanged, halos, grade order, preview/export match
  collage.test.ts  collage geometry for all 819 format/layout/style/spacing cases
  session.test.ts  the editing rules: adjustments kept across films, mist kept across recipes
  fixtures/        gradient.png (the film tests' input) and parity-cases.json (the film and recipe cases)
```

Emulsion is a port of [Photochrome](https://github.com/alexanderawerin/photochrome) by Alexander Awerin.

## License

GPL-3.0 (see `LICENSE`), the same as Photochrome, from which the engine, film profiles, recipes and demo photos are
derived. Demo photos by Alexander Awerin (Unsplash). Not affiliated with FUJIFILM Corporation or Leica Camera AG; film
simulation and look names are used for reference only.
