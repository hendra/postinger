import { defineConfig } from 'wxt';
import preact from '@preact/preset-vite';
import fs from 'node:fs';
import path from 'node:path';

function compactHtmlProduction() {
  const minify = (html: string): string =>
    html
      .replace(/<!--(?!\[)[\s\S]*?-->/g, '')
      .replace(/>\s+</g, '><')
      .replace(/\s{2,}/g, ' ')
      .trim();

  let outDir = '';

  return {
    name: 'compact-html-production',
    apply: 'build' as const,
    enforce: 'post' as const,
    configResolved(config: { root: string; build: { outDir: string } }) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    transformIndexHtml: minify,
    generateBundle(
      _options: unknown,
      bundle: Record<string, { type: string; fileName?: string; source?: string | Uint8Array }>,
    ) {
      for (const asset of Object.values(bundle)) {
        if (asset.type !== 'asset' || !asset.fileName?.endsWith('.html')) continue;
        const source =
          typeof asset.source === 'string'
            ? asset.source
            : new TextDecoder().decode((asset.source as Uint8Array) ?? new Uint8Array());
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
  vite: () => ({
    plugins: [preact(), compactHtmlProduction()],
  }),
  manifest: {
    name: 'Postinger',
    description: 'Quick-share articles, curate images, and manage your Postinger social queue.',
    permissions: ['activeTab', 'contextMenus', 'storage', 'scripting'],
    host_permissions: [
      'https://api.postinger.id/*',
      'https://app.postinger.id/*',
      'http://localhost/*',
    ],
    action: {
      default_title: 'Postinger',
    },
    commands: {
      _execute_action: {
        suggested_key: {
          default: 'Alt+Shift+P',
        },
        description: 'Open Postinger composer',
      },
    },
    browser_specific_settings: {
      gecko: {
        id: 'extension@postinger.id',
        strict_min_version: '121.0',
      },
    },
  },
  hooks: {
    'build:manifestGenerated': (_wxt, manifest) => {
      if (manifest.action) {
        delete manifest.action.default_popup;
      }
    },
  },
});
