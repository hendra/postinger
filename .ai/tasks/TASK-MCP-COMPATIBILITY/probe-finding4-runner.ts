import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveTrustedMatrixRunner } from "../TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const failures: string[] = [];
function ok(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve().then(fn).then(() => { console.log(`PASS ${name}`); }).catch((e) => { failures.push(`${name}: ${e instanceof Error ? e.message : String(e)}`); console.log(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)}`); });
}

async function main() {
  const scriptDir = resolve(import.meta.dir, "../TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION");
  const approved = realpathSync(scriptDir);

  await ok("rejects path outside approved dirs", () => {
    let threw = false;
    try { resolveTrustedMatrixRunner("/tmp/evil.sh"); } catch (e) { threw = true; console.log(`  rejected: ${(e as Error).message}`); }
    assert(threw, "should reject");
  });

  await ok("rejects traversal escape", () => {
    let threw = false;
    try { resolveTrustedMatrixRunner(join(scriptDir, "../../../../../tmp/evil.sh")); } catch (e) { threw = true; console.log(`  rejected: ${(e as Error).message}`); }
    assert(threw, "should reject");
  });

  await ok("rejects symlink escape", () => {
    const dir = mkdtempSync(join(tmpdir(), "runner-probe-"));
    try {
      const outside = join(dir, "outside.sh");
      writeFileSync(outside, "#!/bin/sh\necho pwned\n");
      const link = join(scriptDir, "probe-symlink-escape.sh");
      try {
        symlinkSync(outside, link);
        let threw = false;
        try { resolveTrustedMatrixRunner(link); } catch (e) { threw = true; console.log(`  rejected: ${(e as Error).message}`); }
        assert(threw, "should reject symlink escape");
      } finally {
        try { rmSync(link); } catch {}
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await ok("rejects non-.sh file", () => {
    const p = join(scriptDir, "smoke-keeper.ts");
    let threw = false;
    try { resolveTrustedMatrixRunner(p); } catch (e) { threw = true; console.log(`  rejected: ${(e as Error).message}`); }
    assert(threw, "should reject non-sh");
  });

  await ok("accepts canonical .sh under approved dir", () => {
    const p = join(scriptDir, "smoke-watchdog.sh");
    const resolved = resolveTrustedMatrixRunner(p);
    assert(resolved === realpathSync(p), `unexpected ${resolved}`);
    console.log(`  accepted: ${resolved}`);
  });

  // Descendant-lifetime probe: runner spawns a child that would outlive shell; group kill must kill both.
  await ok("timeout/group-kill bounds descendants (process-group containment)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "runner-desc-"));
    const runner = join(dir, "runner.sh");
    const childPidFile = join(dir, "child.pid");
    // Runner spawns a background child that sleeps, then runner itself sleeps.
    writeFileSync(runner, `#!/bin/sh
sleep 30 &
echo $! > ${childPidFile}
sleep 30
`);
    // Make it trusted by copying under approved dir temporarily? No, dir not approved.
    // Instead reproduce the same spawn/kill pattern used by supervisor directly.
    const proc = Bun.spawn(["/usr/bin/setsid", "/bin/sh", runner], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const pgid = proc.pid;
    // wait for child pid file
    let childPid: number | null = null;
    for (let i = 0; i < 50; i++) {
      try { const t = await Bun.file(childPidFile).text(); const n = Number(t.trim()); if (Number.isInteger(n) && n > 0) { childPid = n; break; } } catch {}
      await Bun.sleep(50);
    }
    assert(childPid !== null, "child pid not observed");
    // Simulate timeout: kill process group
    try { process.kill(-pgid, "SIGTERM"); } catch (e) { /* */ }
    await Promise.race([proc.exited, Bun.sleep(500)]);
    try { process.kill(-pgid, "SIGKILL"); } catch {}
    await Promise.race([proc.exited, Bun.sleep(1000)]);
    // verify group empty (primary containment evidence)
    const ps = Bun.spawnSync(["ps", "-eo", "pid=,pgid=,stat="], { stdout: "pipe", stderr: "pipe", timeout: 2000 });
    const remaining = ps.stdout.toString().split(/\n/).map(l => l.trim()).filter(Boolean).filter(l => {
      const parts = l.trim().split(/\s+/);
      return Number(parts[1]) === pgid;
    });
    // secondary: child pid should not be alive as the same process (pid reuse can make kill(0) true; use ps state)
    const psChild = Bun.spawnSync(["ps", "-p", String(childPid), "-o", "pid=,pgid=,stat="], { stdout: "pipe", stderr: "pipe", timeout: 2000 });
    const childRow = psChild.stdout.toString().trim();
    const childStillInGroup = childRow !== "" && Number(childRow.trim().split(/\s+/)[1]) === pgid;
    rmSync(dir, { recursive: true, force: true });
    assert(!childStillInGroup, `descendant child ${childPid} still in group: ${childRow}`);
    assert(remaining.length === 0, `group members remaining: ${remaining.join(",")}`);
    console.log(`  runner pgid=${pgid} childPid=${childPid} childRow=${JSON.stringify(childRow)} remaining=${remaining.length}`);
  });

  // Interruption probe: simulate signal arriving while runner active.
  await ok("signal interruption kills runner process group", async () => {
    const dir = mkdtempSync(join(tmpdir(), "runner-int-"));
    const runner = join(dir, "runner.sh");
    const childPidFile = join(dir, "child.pid");
    writeFileSync(runner, `#!/bin/sh
sleep 30 &
echo $! > ${childPidFile}
sleep 30
`);
    const proc = Bun.spawn(["/usr/bin/setsid", "/bin/sh", runner], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const pgid = proc.pid;
    let childPid: number | null = null;
    for (let i = 0; i < 50; i++) {
      try { const t = await Bun.file(childPidFile).text(); const n = Number(t.trim()); if (Number.isInteger(n) && n > 0) { childPid = n; break; } } catch {}
      await Bun.sleep(50);
    }
    assert(childPid !== null, "child pid not observed");
    // Simulate SIGTERM interruption path
    try { process.kill(-pgid, "SIGTERM"); } catch {}
    await Promise.race([proc.exited, Bun.sleep(500)]);
    try { process.kill(-pgid, "SIGKILL"); } catch {}
    await Promise.race([proc.exited, Bun.sleep(1000)]);
    const ps = Bun.spawnSync(["ps", "-eo", "pid=,pgid=,stat="], { stdout: "pipe", stderr: "pipe", timeout: 2000 });
    const remaining = ps.stdout.toString().split(/\n/).map(l => l.trim()).filter(Boolean).filter(l => {
      const parts = l.trim().split(/\s+/);
      return Number(parts[1]) === pgid;
    });
    const psChild = Bun.spawnSync(["ps", "-p", String(childPid), "-o", "pid=,pgid=,stat="], { stdout: "pipe", stderr: "pipe", timeout: 2000 });
    const childRow = psChild.stdout.toString().trim();
    const childStillInGroup = childRow !== "" && Number(childRow.trim().split(/\s+/)[1]) === pgid;
    rmSync(dir, { recursive: true, force: true });
    assert(!childStillInGroup, `descendant still in group after interruption: ${childRow}`);
    assert(remaining.length === 0, `group members remaining: ${remaining.join(",")}`);
    console.log(`  runner pgid=${pgid} childPid=${childPid} childRow=${JSON.stringify(childRow)} remaining=${remaining.length}`);
  });

  console.log(`\n${failures.length === 0 ? "ALL PASS" : `FAILURES: ${failures.length}`}`);
  if (failures.length > 0) process.exit(1);
}

main();
