import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// Postinger.id — Astro on Cloudflare WORKER (SSR)
// Uses @astrojs/cloudflare adapter. Build outputs dist/_worker.js
// Static assets are served via Workers Static Assets (dist/client)
export default defineConfig({
  site: 'https://postinger.id',
  output: 'server',
  adapter: cloudflare({
    platformProxy: {
      enabled: true
    },
    imageService: 'cloudflare'
  }),
  vite: {
    build: {
      cssMinify: true
    }
  }
});
