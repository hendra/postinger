import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://jadwaloka.id',
  output: 'static',
  trailingSlash: 'never',
  compressHTML: true,
  server: { port: 4321 },
  redirects: {
    '/data-deletion': '/penghapusan-data',
  },
  vite: {
    plugins: [tailwindcss()],
    server: { strictPort: true },
  },
});
