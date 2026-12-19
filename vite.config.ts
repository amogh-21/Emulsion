import { defineConfig } from 'vite';

// Relative asset URLs, so the built site works from any folder, such as a GitHub Pages project site.
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
