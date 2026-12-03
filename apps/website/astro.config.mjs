import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://postinger.id',
  output: 'static',
  vite: { build: { cssMinify: true } }
});
