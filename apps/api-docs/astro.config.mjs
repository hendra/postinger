import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://docs.postinger.id',
  output: 'static',
  compressHTML: true,
  server: { port: 4323 },
  vite: {
    plugins: [tailwindcss()],
    server: { strictPort: true },
  },
});
