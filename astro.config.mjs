import { defineConfig } from 'astro/config';

// Postinger.id — Static site optimized for Cloudflare Pages
// No adapter needed for static output. Pages serves ./dist directly.
export default defineConfig({
  site: 'https://postinger.id',
  output: 'static',
  build: {
    inlineStylesheets: 'auto'
  },
  vite: {
    build: {
      cssMinify: true
    }
  }
});
