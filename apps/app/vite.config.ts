import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { postingerPwaPlugin } from './src/pwa/vite-pwa-plugin';

export default defineConfig({
  plugins: [preact(), postingerPwaPlugin()],
  envPrefix: 'PUBLIC_',
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
});
