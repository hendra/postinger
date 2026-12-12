import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import fs from 'node:fs';
import path from 'node:path';

function compactHtmlProduction(): Plugin {
  const minify = (html: string): string =>
    html
      .replace(/<!--(?!\[)[\s\S]*?-->/g, '')
      .replace(/>\s+</g, '><')
      .replace(/\s{2,}/g, ' ')
      .trim();

  let outDir = '';

  return {
    name: 'compact-html-production',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    transformIndexHtml: minify,
    generateBundle(_options, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type !== 'asset' || !asset.fileName.endsWith('.html')) continue;
        const source =
          typeof asset.source === 'string'
            ? asset.source
            : new TextDecoder().decode(asset.source as Uint8Array);
        asset.source = minify(source);
      }
    },
    closeBundle() {
      if (!outDir || !fs.existsSync(outDir)) return;
      const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith('.html')) {
            const html = fs.readFileSync(full, 'utf-8');
            const compacted = minify(html);
            if (compacted !== html) fs.writeFileSync(full, compacted);
          }
        }
      };
      walk(outDir);
    },
  };
}

export default defineConfig({
  plugins: [preact(), compactHtmlProduction()],
  envPrefix: 'PUBLIC_',
  server: { port: 5174, strictPort: true },
  preview: { port: 4174, strictPort: true },
  build: {
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        manualChunks: {
          supabase: ['@supabase/supabase-js'],
        },
      },
    },
  },
});
