import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export const BINARY_TARGETS = [
  'bun-linux-x64',
  'bun-linux-arm64',
  'bun-darwin-arm64',
  'bun-darwin-x64',
  'bun-windows-x64',
] as const;

export type BinaryTarget = (typeof BINARY_TARGETS)[number];

export async function buildBinaries(
  targets: readonly string[] = BINARY_TARGETS
): Promise<void> {
  const cliRoot = path.resolve(import.meta.dir, '..');
  const outDir = path.join(cliRoot, 'dist', 'bin');
  await mkdir(outDir, { recursive: true });

  for (const target of targets) {
    const outfile = path.join('dist', 'bin', `jadwaloka-${target}`);
    console.log(`Building ${target} -> ${outfile}`);

    const proc = Bun.spawn(
      [
        process.execPath,
        'build',
        'src/index.ts',
        '--compile',
        `--target=${target}`,
        `--outfile=${outfile}`,
      ],
      {
        cwd: cliRoot,
        stdout: 'inherit',
        stderr: 'inherit',
      }
    );

    const exitCode = await proc.exited;
    if (exitCode !== 0) {
      throw new Error(`Failed to compile binary for target ${target} (exit code ${exitCode})`);
    }
  }
}

if (import.meta.main) {
  await buildBinaries();
}
