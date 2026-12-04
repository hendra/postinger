import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://postinger.id',
  output: 'static',
  server: { port: 4321 },
  vite: {
    plugins: [tailwindcss()],
    server: { strictPort: true },
  },
});
