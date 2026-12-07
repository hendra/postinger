import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { buildServiceWorkerSource } from './sw-template';

const EXCLUDED_PATHS = new Set(['/sw.js', '/index.html', '/_headers', '/_redirects']);

function collectFiles(dir: string, root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectFiles(full, root));
    } else {
      const rel = `/${relative(root, full).replace(/\\/g, '/')}`;
      if (!EXCLUDED_PATHS.has(rel) && !rel.endsWith('.map')) {
        out.push(rel);
      }
    }
  }
  return out;
}

/**
 * Emits `dist/sw.js` at the end of Vite production/staging builds with all
 * static assets precached under a content-hashed cache version.
 */
export function postingerPwaPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'postinger-pwa',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = collectFiles(outDir, outDir);
      const precacheUrls = Array.from(new Set(['/', ...files]));
      const hash = createHash('sha256');
      for (const file of files.sort()) {
        hash.update(file);
        hash.update(readFileSync(join(outDir, file.slice(1))));
      }
      const version = hash.digest('hex').slice(0, 12);
      const swSource = buildServiceWorkerSource(precacheUrls, version);
      writeFileSync(join(outDir, 'sw.js'), swSource, 'utf8');
    },
  };
}
