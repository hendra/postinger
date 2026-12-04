import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  plugins: [preact()],
  envPrefix: 'PUBLIC_',
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
});
