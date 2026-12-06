/**
 * smoke-watchdog.ts (compat wrapper)
 *
 * Delegates to smoke-watchdog.sh which implements the OS-timed deadline using
 * /bin/sh + /usr/bin/sleep + `kill -KILL 0`. The actual deadline is enforced by
 * the OS sleep process, not this wrapper's JS event loop.
 *
 * Preferred direct usage: /bin/sh smoke-watchdog.sh <seconds>
 */
function argSeconds(argv: string[]): string {
  const idx = argv.indexOf("--seconds");
  if (idx === -1 || idx + 1 >= argv.length) {
    process.stderr.write("WATCHDOG_ERROR:missing_seconds\n");
    process.exit(2);
  }
  return argv[idx + 1] ?? "";
}

async function main(): Promise<void> {
  const seconds = argSeconds(process.argv.slice(2));
  const scriptDir = (process.argv[1] ?? ".").replace(/\/[^/]+$/, "");
  const shPath = `${scriptDir}/smoke-watchdog.sh`;
  const p = Bun.spawn(["/bin/sh", shPath, seconds], {
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env },
  });
  const code = await p.exited;
  process.exit(typeof code === "number" ? code : 2);
}

void main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`WATCHDOG_ERROR:${msg}\n`);
  process.exit(2);
});
