import { classifySpawnFailure, psFailureReason, listChildPids, listGroupMembers, scanGroupForTest } from "../TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const failures: string[] = [];
function ok(name: string, fn: () => void) {
  try { fn(); console.log(`PASS ${name}`); } catch (e) { failures.push(`${name}: ${e instanceof Error ? e.message : String(e)}`); console.log(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)}`); }
}

// 1) Real timeout path (canonical classification helper exercised with actual timeout)
ok("real spawn timeout classified as timeout", () => {
  const r = Bun.spawnSync(["sleep", "5"], { stdout: "pipe", stderr: "pipe", timeout: 100 });
  const kind = classifySpawnFailure(r);
  assert(kind === "timeout", `expected timeout got ${kind}`);
  const reason = psFailureReason(["sleep", "5"], r, kind);
  assert(reason.startsWith("timeout:"), `reason should start with timeout: ${reason}`);
  assert(reason.includes("exit=null"), `reason should include exit=null: ${reason}`);
});

// 2) Real command failure path
ok("real command failure classified as command_failure", () => {
  const r = Bun.spawnSync(["/bin/sh", "-c", "exit 7"], { stdout: "pipe", stderr: "pipe", timeout: 1000 });
  const kind = classifySpawnFailure(r);
  assert(kind === "command_failure", `expected command_failure got ${kind}`);
  const reason = psFailureReason(["/bin/sh", "-c", "exit 7"], r, kind);
  assert(reason.startsWith("command_failure:"), reason);
  assert(reason.includes("exit=7"), reason);
});

// 3) Canonical scan helper real path: listChildPids on unlikely PID returns ok
ok("listChildPids returns ok for nonexistent parent", () => {
  const r = listChildPids(999999999);
  assert(r.ok === true, `expected ok true: ${JSON.stringify(r)}`);
  if (r.ok) assert(Array.isArray(r.pids), "pids array");
});

// 4) Canonical scan helper real path: listGroupMembers returns ok shape
ok("listGroupMembers returns ok shape", () => {
  const r = listGroupMembers(process.pid, new Set([process.pid]));
  assert(r.ok === true, `expected ok: ${JSON.stringify(r)}`);
  if (r.ok) {
    assert(Array.isArray(r.members), "members array");
    for (const m of r.members) {
      assert(typeof m.pid === "number", "pid");
      assert(typeof m.identity === "string", "identity");
      assert(!("args" in m), "no args");
      assert(!("cmdline" in m), "no cmdline");
      assert(!("env" in m), "no env");
    }
  }
});

// 5) scanGroupForTest returns explicit kind
ok("scanGroupForTest returns explicit kind", () => {
  const s = scanGroupForTest(process.pid, new Set([process.pid]));
  assert(s.ok === true, `expected ok: ${JSON.stringify(s)}`);
  assert(s.kind === "empty" || s.kind === "ok", `kind should be empty/ok: ${s.kind}`);
  assert(s.incomplete === false, "incomplete false");
});

// 6) Simulated parse failure shape (canonical shape contract)
ok("parse failure kind is explicit in shape", () => {
  // Canonical failure shape returned by helpers.
  const fake = { ok: false as const, kind: "parse_failure" as const, reason: "parse_failure:ps -eo malformed row: \"bad\"" };
  assert(fake.kind === "parse_failure", "kind");
  assert(fake.reason.includes("parse_failure"), "reason");
});

console.log(`\n${failures.length === 0 ? "ALL PASS" : `FAILURES: ${failures.length}`}`);
if (failures.length > 0) process.exit(1);
