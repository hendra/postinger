/**
 * smoke-supervisor.ts
 *
 * Supervisor for the isolated Wrangler smoke test lifecycle.
 * - Bun 1.4.4 only. No Node.js runtime.
 * - Never signals Keeper by PID/PGID and never calls Keeper termination APIs.
 * - Communicates with Keeper only via Bun IPC.
 * - Creates unique evidence/tmp dirs atomically; never reuses existing dirs.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

type KeeperReady = {
  type: "READY";
  keeperPid: number;
  keeperPgid: number;
  keeperSid: number;
  wranglerPid: number;
  wranglerPgid: number;
  wranglerSid: number;
};

type KeeperInitFail = { type: "INIT_FAIL"; reason: string };

type ProcessMember = {
  pid: number;
  ppid: number | null;
  pgid: number;
  sid: number | null;
  stat: string;
  comm: string;
  exeBasename: string | null;
  identity: string;
  identityQuality: "pid_starttime" | "pid_only";
};

type ScanFailureKind = "timeout" | "command_failure" | "parse_failure" | "empty" | "ok";

type ProcessScan = {
  at: string;
  ok: boolean;
  kind: ScanFailureKind;
  members: ProcessMember[];
  error: string | null;
  incomplete: boolean;
};

type KeeperCleanupResult = {
  type: "CLEANUP_RESULT";
  wranglerExited: boolean;
  wranglerExitCode: number | null;
  wranglerSignalCode: string | null;
  wranglerExitObserved: boolean;
  wranglerExitObservationError: string | null;
  graceTimedOut: boolean;
  nonKeeperMembersRemaining: number | null;
  initialNonKeeperMembers?: ProcessMember[];
  finalNonKeeperMembers?: ProcessMember[];
  transientMembersObserved?: ProcessMember[];
  initialScan?: ProcessScan;
  finalScan?: ProcessScan;
  watchdogChildScanError?: string | null;
  groupScanError?: string | null;
  watchdogReady: boolean;
  watchdogError: string | null;
  watchdogPid?: number | null;
  cleanupFailed: boolean;
  cleanupReason: string | null;
};

type KeeperMsg = KeeperReady | KeeperInitFail | KeeperCleanupResult | { type?: string; [k: string]: unknown };

const SCRIPT_DIR = import.meta.dir;
const KEEPER_PATH = process.env.KEEPER_PATH_OVERRIDE ?? join(SCRIPT_DIR, "smoke-keeper.ts");
const WATCHDOG_PATH = join(SCRIPT_DIR, "smoke-watchdog.ts");
const PORT = 8799;
const INIT_DEADLINE_MS = 10_000;
const HEALTH_DEADLINE_MS = 30_000;
const SHUTDOWN_WAIT_MS = 12_000;
const CURL_TIMEOUT_MS = 2000;
const MATRIX_RUNNER_TIMEOUT_MS = 120_000;

// Documented bounded matrix-runner contract (Stage 2 lifecycle, no undocumented env hook):
// - Invocation: pass `--matrix-runner <path>` to smoke-supervisor.ts.
//   Optional: `--matrix-timeout-ms <ms>` (bounded; default 120000; max 300000).
// - Trust boundary: runner must realpath-resolve to an existing regular .sh file under an
//   approved directory (SCRIPT_DIR or TASK-MCP-COMPATIBILITY task dir). Traversal/symlink
//   escapes are rejected. No arbitrary shell content paths.
// - Start: only after health check passes and before normal SHUTDOWN request.
// - Inputs to runner: argv [--target-base-url <url> --evidence-dir <dir>] and env
//   STAGE2_TARGET_BASE_URL, STAGE2_EVIDENCE_DIR, STAGE2_TMP_SMOKE_DIR.
// - Success/failure: exit code 0 => matrix_runner_pass; nonzero/timeout/spawn error/signal =>
//   recordFailure(...) then supervisor requests SHUTDOWN and reports non-success outcome
//   (cleanup outcome remains evidence-based).
// - Bounded: runner is spawned in its own process group (setsid); timeout/signal kills the
//   whole runner process group (TERM then KILL) and records termination evidence.

const APPROVED_MATRIX_RUNNER_DIRS = [
  SCRIPT_DIR,
  resolve(SCRIPT_DIR, "../TASK-MCP-COMPATIBILITY"),
];

function isPathWithin(dir: string, target: string): boolean {
  const rel = target === dir ? "" : target.startsWith(dir + "/") ? target.slice(dir.length + 1) : null;
  return rel !== null;
}

function resolveTrustedMatrixRunner(input: string): string {
  const abs = resolve(input);
  let canonical: string;
  try {
    canonical = realpathSync(abs);
  } catch (err) {
    throw new Error(`--matrix-runner realpath failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(canonical);
  } catch (err) {
    throw new Error(`--matrix-runner stat failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!st.isFile()) throw new Error(`--matrix-runner must be a regular file: ${canonical}`);
  if (!canonical.endsWith(".sh")) throw new Error(`--matrix-runner must be a .sh file under approved dir: ${canonical}`);
  const approved = APPROVED_MATRIX_RUNNER_DIRS.map((d) => {
    try { return realpathSync(d); } catch { return resolve(d); }
  });
  const within = approved.some((dir) => isPathWithin(dir, canonical));
  if (!within) {
    throw new Error(`--matrix-runner rejected: path is outside approved directories (approved=${approved.join(",")} actual=${canonical})`);
  }
  return canonical;
}

function parseSupervisorArgs(argv: string[]): { matrixRunner: string | null; matrixTimeoutMs: number } {
  let matrixRunner: string | null = null;
  let matrixTimeoutMs = MATRIX_RUNNER_TIMEOUT_MS;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--matrix-runner") {
      const v = argv[++i];
      if (!v) throw new Error("--matrix-runner requires a path");
      matrixRunner = resolveTrustedMatrixRunner(v);
    } else if (a === "--matrix-timeout-ms") {
      const v = argv[++i];
      const n = Number(v);
      if (!Number.isInteger(n) || n <= 0 || n > 300_000) throw new Error("--matrix-timeout-ms must be integer 1..300000");
      matrixTimeoutMs = n;
    } else if (a === "--help") {
      console.log("Usage: bun smoke-supervisor.ts [--matrix-runner <path>] [--matrix-timeout-ms <ms>]");
      console.log(`Approved runner dirs: ${APPROVED_MATRIX_RUNNER_DIRS.join(", ")}`);
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  return { matrixRunner, matrixTimeoutMs };
}

let cleanupFailed = false;
let keeperExitObserved = false;
let keeperExitCode: number | null = null;
let keeperSignalCode: string | null = null;
let latchedSignal: "SIGINT" | "SIGTERM" | null = null;
let latchedExitCode: number | null = null;
let cleanupResult: KeeperCleanupResult | null = null;
let initFail: KeeperInitFail | null = null;
let readyPayload: KeeperReady | null = null;
let shutdownRequested = false;
let shutdownSent = false;
let shutdownSendError: string | null = null;
let disconnectAfterSendFailure = false;
let matrixRunnerResult: {
  ran: boolean;
  path: string | null;
  exitCode: number | null;
  signalCode: string | null;
  timedOut: boolean;
  interruptedBySignal: string | null;
  error: string | null;
  stdoutPath: string | null;
  stderrPath: string | null;
  runnerPgid: number | null;
  processGroupKillAttempted: boolean;
  processGroupKillEvidence: string | null;
} = { ran: false, path: null, exitCode: null, signalCode: null, timedOut: false, interruptedBySignal: null, error: null, stdoutPath: null, stderrPath: null, runnerPgid: null, processGroupKillAttempted: false, processGroupKillEvidence: null };

let activeMatrixRunnerProc: ReturnType<typeof Bun.spawn> | null = null;
let activeMatrixRunnerPgid: number | null = null;

function log(msg: string): void {
  console.error(`[supervisor] ${msg}`);
}

function recordFailure(reason: string): void {
  cleanupFailed = true;
  log(`FAILURE: ${reason}`);
}

function writeJson(filePath: string, value: unknown): void {
  writeFileSync(filePath, JSON.stringify(value, null, 2));
}

function isExecutable(cmd: string): boolean {
  const r = Bun.spawnSync(["sh", "-lc", `command -v ${cmd}`], { stdout: "pipe", stderr: "pipe", timeout: 2000 });
  return r.exitCode === 0;
}

function parseSsListeners(stdout: string, port: number): { ok: boolean; listeners: string[]; reason?: string } {
  const lines = stdout.split(/\n/).map((l) => l.trimEnd());
  if (lines.length === 0 || !lines[0].toLowerCase().includes("local address")) {
    return { ok: false, listeners: [], reason: "ss output missing header" };
  }
  const listeners: string[] = [];
  for (const line of lines.slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    // ss -ltn: State Recv-Q Send-Q Local Address:Port Peer Address:Port
    if (parts.length < 4) return { ok: false, listeners: [], reason: `unparseable ss row: ${JSON.stringify(line)}` };
    const local = parts[3];
    const m = local.match(/:(\d+)$/);
    if (!m) return { ok: false, listeners: [], reason: `missing port in ss row: ${JSON.stringify(line)}` };
    if (Number(m[1]) === port) listeners.push(trimmed);
  }
  return { ok: true, listeners };
}

function verifyPortReleasedFailClosed(port: number): { ok: boolean; reason: string } {
  const ss = Bun.spawnSync(["ss", "-H", "-ltn"], { stdout: "pipe", stderr: "pipe", timeout: 2000 });
  if (ss.exitCode !== 0) {
    return { ok: false, reason: `ss failed: exit=${String(ss.exitCode)} stderr=${ss.stderr.toString().trim()}` };
  }
  const header = "Local Address:Port";
  const parsed = parseSsListeners(`${header}\n${ss.stdout.toString()}`, port);
  if (!parsed.ok) return { ok: false, reason: parsed.reason ?? "ss parse failed" };
  if (parsed.listeners.length > 0) {
    return { ok: false, reason: `port ${port} still has listeners: ${parsed.listeners.join(" | ")}` };
  }
  const curl = Bun.spawnSync(["curl", "-sS", "--max-time", "2", `http://127.0.0.1:${port}/v1/health`], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: 3000,
  });
  if (curl.exitCode === 7) return { ok: true, reason: "ss clear and curl exit 7 (connection refused)" };
  return { ok: false, reason: `curl probe did not confirm refusal: exit=${String(curl.exitCode)}` };
}

function ensureUniqueFreshDir(label: string, explicitPath?: string): string {
  if (explicitPath) {
    if (existsSync(explicitPath)) {
      throw new Error(`${label} path already exists (refusing reuse): ${explicitPath}`);
    }
    // atomic create; fails if exists/races
    mkdirSync(explicitPath, { recursive: false });
    const entries = readdirSync(explicitPath);
    if (entries.length !== 0) {
      throw new Error(`${label} is not empty after creation: ${explicitPath}`);
    }
    return explicitPath;
  }
  const dir = mkdtempSync(join(tmpdir(), `${label}-`));
  const entries = readdirSync(dir);
  if (entries.length !== 0) {
    throw new Error(`${label} mkdtemp returned non-empty dir: ${dir}`);
  }
  return dir;
}

async function waitForHealth(port: number, deadlineMs: number, shouldAbort: () => string | null): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    const abortReason = shouldAbort();
    if (abortReason) throw new Error(`health wait aborted: ${abortReason}`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/health`, { signal: AbortSignal.timeout(2000) });
      if (res.status === 200) return;
    } catch {
      // retry
    }
    await Bun.sleep(250);
  }
  throw new Error(`health check did not become ready within ${deadlineMs}ms`);
}

function killRunnerProcessGroup(reason: string): void {
  // Runner-only signaling (NOT keeper). Runner is spawned as its own session/process group
  // leader via setsid, so pid === pgid for the runner group we own.
  const proc = activeMatrixRunnerProc;
  const pgid = activeMatrixRunnerPgid ?? proc?.pid ?? null;
  if (!proc || !pgid) return;
  matrixRunnerResult.processGroupKillAttempted = true;
  const evidence: string[] = [`reason=${reason}`, `pgid=${pgid}`];
  try {
    process.kill(-pgid, "SIGTERM");
    evidence.push("sigterm=sent");
  } catch (err) {
    evidence.push(`sigterm_error=${err instanceof Error ? err.message : String(err)}`);
  }
  // Escalate to SIGKILL after a short bounded wait using a background shell timer.
  try {
    const killer = Bun.spawnSync([
      "/bin/sh",
      "-lc",
      "sleep 2; kill -KILL -\"$1\" 2>/dev/null || true",
      "sh",
      String(pgid),
    ], { stdout: "pipe", stderr: "pipe", timeout: 4000 });
    evidence.push(`sigkill_escalation_exit=${String(killer.exitCode)}`);
  } catch (err) {
    evidence.push(`sigkill_escalation_error=${err instanceof Error ? err.message : String(err)}`);
  }
  matrixRunnerResult.processGroupKillEvidence = evidence.join(" ");
  log(`matrix runner process group kill attempted (${matrixRunnerResult.processGroupKillEvidence})`);
}

async function requestShutdown(keeper: ReturnType<typeof Bun.spawn>, reason: string): Promise<void> {
  // If a matrix runner is active, interrupt its whole process group first so shutdown is not
  // blocked by a runaway runner/descendant.
  if (activeMatrixRunnerProc && !activeMatrixRunnerProc.killed) {
    matrixRunnerResult.interruptedBySignal = matrixRunnerResult.interruptedBySignal ?? reason;
    killRunnerProcessGroup(`shutdown:${reason}`);
  }
  if (shutdownRequested) return;
  shutdownRequested = true;
  log(`requesting shutdown: ${reason}`);
  try {
    keeper.send({ type: "SHUTDOWN" });
    shutdownSent = true;
    log("SHUTDOWN sent");
  } catch (err) {
    shutdownSendError = err instanceof Error ? err.message : String(err);
    recordFailure(`shutdown_send_failed:${shutdownSendError}`);
    // Use IPC disconnection to trigger Keeper-owned cleanup.
    try {
      const maybeDisconnect = (keeper as unknown as { disconnect?: () => void }).disconnect;
      if (typeof maybeDisconnect === "function") {
        maybeDisconnect();
        disconnectAfterSendFailure = true;
        log("IPC disconnected after SHUTDOWN send failure");
      } else {
        recordFailure("keeper_disconnect_unavailable_after_send_failure");
      }
    } catch (disconnectErr) {
      const msg = disconnectErr instanceof Error ? disconnectErr.message : String(disconnectErr);
      recordFailure(`disconnect_after_send_failure_failed:${msg}`);
    }
  }
}

async function main(): Promise<void> {
  const { matrixRunner, matrixTimeoutMs } = parseSupervisorArgs(process.argv.slice(2));
  // Atomic unique dirs. Never reuse existing dirs.
  const tmpSmokeDir = ensureUniqueFreshDir("postinger-mcp-smoke", process.env.TMP_SMOKE_DIR_EXPLICIT);
  const evidenceDir = ensureUniqueFreshDir("postinger-mcp-evidence", process.env.EVIDENCE_DIR_EXPLICIT);

  // Create required subdirs/files inside fresh dirs only.
  mkdirSync(join(tmpSmokeDir, "home"));
  mkdirSync(join(tmpSmokeDir, "xdg-config"));
  mkdirSync(join(tmpSmokeDir, "xdg-cache"));
  mkdirSync(join(tmpSmokeDir, "tmp"));
  mkdirSync(join(tmpSmokeDir, "state"));
  writeFileSync(join(tmpSmokeDir, ".dev.vars"), "");

  const wranglerConfig = join(tmpSmokeDir, "wrangler.toml");
  const repoRoot = "/home/hendra/Documents/projects/personal/postinger";
  // tsconfig is passed as wrangler CLI arg (--tsconfig) by keeper, not in toml.
  // Reason: wrangler 4.171.0 mangled absolute tsconfig path from wrangler.toml on dev
  // (missing leading slash in resolved path), causing startup failure. The --tsconfig
  // CLI arg is supported by `wrangler dev --help` and preserves the intended tsconfig.
  writeFileSync(wranglerConfig, [
    'name = "postinger-api-smoke"',
    `main = "${repoRoot}/apps/api/src/index.ts"`,
    'compatibility_date = "2025-01-01"',
    'compatibility_flags = ["nodejs_compat"]',
    "",
    "[vars]",
    'FRONTEND_SITE_URL = "http://localhost:4321"',
    'FRONTEND_APP_URL = "http://localhost:5173"',
    'FRONTEND_ADMIN_URL = "http://localhost:5174"',
    `API_PUBLIC_URL = "http://127.0.0.1:${PORT}"`,
    'SUPABASE_URL = "http://127.0.0.1:59999"',
    'SUPABASE_ANON_KEY = "inert-test-anon-key"',
    'SUPABASE_SERVICE_ROLE_KEY = "inert-test-service-role-key"',
    "",
  ].join("\n"));

  const evidenceMetaPath = join(evidenceDir, "supervisor-meta.json");
  const cleanupDiagnosticsPath = join(evidenceDir, "cleanup-diagnostics.json");
  const keeperStdoutPath = join(evidenceDir, "keeper.stdout.log");
  const keeperStderrPath = join(evidenceDir, "keeper.stderr.log");

  writeJson(evidenceMetaPath, {
    tmpSmokeDir,
    evidenceDir,
    wranglerConfig,
    keeperPath: KEEPER_PATH,
    watchdogPath: WATCHDOG_PATH,
    port: PORT,
    matrixRunner,
    matrixTimeoutMs,
    startedAt: new Date().toISOString(),
  });

  // Preflight
  for (const cmd of ["bunx", "setsid", "ps", "ss", "curl"]) {
    if (!isExecutable(cmd)) throw new Error(`required command not found: ${cmd}`);
  }
  const portPre = verifyPortReleasedFailClosed(PORT);
  if (!portPre.ok) throw new Error(`port ${PORT} not free before start: ${portPre.reason}`);

  const safePath = [
    "/home/hendra/.bun/bin",
    "/home/hendra/.nvm/versions/node/v24.18.0/bin",
    "/usr/bin",
    "/bin",
  ].join(":");

  let keeper!: ReturnType<typeof Bun.spawn>;
  const onIpc = (raw: unknown): void => {
    const msg = raw as KeeperMsg;
    if (!msg || typeof msg !== "object" || typeof (msg as { type?: unknown }).type !== "string") return;
    if (msg.type === "READY") {
      readyPayload = msg as KeeperReady;
      log(`READY received keeper=${readyPayload.keeperPid} wrangler=${readyPayload.wranglerPid}`);
    } else if (msg.type === "INIT_FAIL") {
      initFail = msg as KeeperInitFail;
      recordFailure(`keeper_init_fail:${initFail.reason}`);
    } else if (msg.type === "CLEANUP_RESULT") {
      cleanupResult = msg as KeeperCleanupResult;
      if (cleanupResult.cleanupFailed) recordFailure(`keeper_cleanup_failed:${cleanupResult.cleanupReason ?? "unknown"}`);
      log(`CLEANUP_RESULT received (cleanupFailed=${String(cleanupResult.cleanupFailed)})`);
    }
  };

  keeper = Bun.spawn(["/usr/bin/setsid", "/home/hendra/.bun/bin/bun", KEEPER_PATH], {
    cwd: tmpSmokeDir,
    env: {
      PATH: safePath,
      HOME: join(tmpSmokeDir, "home"),
      XDG_CONFIG_HOME: join(tmpSmokeDir, "xdg-config"),
      XDG_CACHE_HOME: join(tmpSmokeDir, "xdg-cache"),
      TMPDIR: join(tmpSmokeDir, "tmp"),
      WRANGLER_SEND_METRICS: "false",
      WRANGLER_CONFIG: wranglerConfig,
      TMP_SMOKE_DIR: tmpSmokeDir,
      EVIDENCE_DIR: evidenceDir,
      SAFE_PATH: safePath,
      PORT: String(PORT),
      WRANGLER_TSCONFIG: join(repoRoot, "apps/api/tsconfig.json"),
    },
    stdin: "ignore",
    stdout: Bun.file(keeperStdoutPath),
    stderr: Bun.file(keeperStderrPath),
    ipc: onIpc,
  });

  const keeperExitedPromise = keeper.exited.then((code) => {
    keeperExitObserved = true;
    keeperExitCode = typeof code === "number" ? code : null;
    keeperSignalCode = typeof keeper.signalCode === "string" && keeper.signalCode.length > 0 ? keeper.signalCode : null;
    return code;
  });

  const requestShutdownOnSignal = (sig: "SIGINT" | "SIGTERM"): void => {
    if (latchedSignal) {
      log(`signal ${sig} received after ${latchedSignal}; ignoring`);
      return;
    }
    latchedSignal = sig;
    latchedExitCode = sig === "SIGINT" ? 130 : 143;
    if (activeMatrixRunnerProc) {
      matrixRunnerResult.interruptedBySignal = sig;
    }
    log(`signal ${sig} latched`);
    void requestShutdown(keeper, `signal_${sig}`);
  };
  process.on("SIGINT", () => requestShutdownOnSignal("SIGINT"));
  process.on("SIGTERM", () => requestShutdownOnSignal("SIGTERM"));

  // Init/readiness gate.
  const initDeadline = Date.now() + INIT_DEADLINE_MS;
  while (Date.now() < initDeadline) {
    if (readyPayload || initFail) break;
    if (keeperExitObserved) break;
    if (shutdownRequested) break;
    await Bun.sleep(50);
  }

  if (initFail) {
    // INIT_FAIL: record (already recorded on receipt) and explicitly attempt SHUTDOWN.
    // Handle race where keeper already exited or shutdown was already requested.
    recordFailure("init_fail_received");
    if (keeperExitObserved) {
      log("keeper exited after INIT_FAIL; shutdown not deliverable");
      recordFailure("init_fail_keeper_already_exited");
    } else {
      await requestShutdown(keeper, "keeper_init_fail");
    }
  } else if (shutdownRequested && !readyPayload) {
    // Shutdown requested during init: wait boundedly for keeper exit.
    recordFailure("shutdown_requested_during_init");
  } else if (!readyPayload) {
    recordFailure(keeperExitObserved ? "keeper_exited_before_ready" : "init_ready_timeout");
    if (!keeperExitObserved) {
      await requestShutdown(keeper, "init_not_ready");
    }
  } else {
    // READY. If shutdown was requested during init, honor it now.
    if (shutdownRequested) {
      await requestShutdown(keeper, "shutdown_latched_before_health");
    } else {
      try {
        await waitForHealth(PORT, HEALTH_DEADLINE_MS, () => {
          if (initFail) return `init_fail:${initFail.reason}`;
          if (keeperExitObserved) return "keeper_exited";
          if (latchedSignal) return `signal:${latchedSignal}`;
          return null;
        });
        log("health check passed");
      } catch (err) {
        recordFailure(`health_check_failed:${err instanceof Error ? err.message : String(err)}`);
      }

      // Bounded external matrix-runner lifecycle (documented contract): runs only after
      // health pass, before SHUTDOWN. Supervisor owns invocation/timeout/result capture.
      matrixRunnerResult = { ran: false, path: matrixRunner, exitCode: null, signalCode: null, timedOut: false, interruptedBySignal: null, error: null, stdoutPath: null, stderrPath: null, runnerPgid: null, processGroupKillAttempted: false, processGroupKillEvidence: null };
      if (!cleanupFailed && matrixRunner) {
        const mrStdout = join(evidenceDir, "matrix-runner.stdout.log");
        const mrStderr = join(evidenceDir, "matrix-runner.stderr.log");
        matrixRunnerResult.ran = true;
        matrixRunnerResult.stdoutPath = mrStdout;
        matrixRunnerResult.stderrPath = mrStderr;
        log(`matrix runner starting (trusted/canonical): ${matrixRunner}`);
        let runnerPgid: number | null = null;
        try {
          // Spawn in its own session/process group so timeout/signal can bound descendants.
          const proc = Bun.spawn(["/usr/bin/setsid", "/bin/sh", matrixRunner, "--target-base-url", `http://127.0.0.1:${PORT}`, "--evidence-dir", evidenceDir], {
            cwd: evidenceDir,
            env: {
              ...process.env,
              STAGE2_TARGET_BASE_URL: `http://127.0.0.1:${PORT}`,
              STAGE2_EVIDENCE_DIR: evidenceDir,
              STAGE2_TMP_SMOKE_DIR: tmpSmokeDir,
            },
            stdin: "ignore",
            stdout: Bun.file(mrStdout),
            stderr: Bun.file(mrStderr),
          });
          activeMatrixRunnerProc = proc;
          activeMatrixRunnerPgid = proc.pid; // setsid => pid==pgid
          runnerPgid = proc.pid;
          matrixRunnerResult.runnerPgid = runnerPgid;
          const raced = await Promise.race([
            proc.exited.then((code) => ({ kind: "exit" as const, code, signal: proc.signalCode })),
            Bun.sleep(matrixTimeoutMs).then(() => ({ kind: "timeout" as const })),
          ]);
          if (raced.kind === "timeout") {
            matrixRunnerResult.timedOut = true;
            recordFailure(`matrix_runner_timeout:${matrixTimeoutMs}ms`);
            killRunnerProcessGroup(`timeout_${matrixTimeoutMs}ms`);
            const afterTerm = await Promise.race([proc.exited.then(() => "exited" as const), Bun.sleep(2000).then(() => "still_running" as const)]);
            if (afterTerm === "still_running") {
              try { process.kill(-runnerPgid, "SIGKILL"); } catch { /* best effort */ }
              await Promise.race([proc.exited, Bun.sleep(2000)]);
            }
            matrixRunnerResult.exitCode = typeof proc.exitCode === "number" ? proc.exitCode : null;
            matrixRunnerResult.signalCode = typeof proc.signalCode === "string" && proc.signalCode ? proc.signalCode : null;
          } else {
            matrixRunnerResult.exitCode = typeof raced.code === "number" ? raced.code : null;
            matrixRunnerResult.signalCode = typeof raced.signal === "string" && raced.signal ? raced.signal : null;
            if (latchedSignal && matrixRunnerResult.interruptedBySignal) {
              recordFailure(`matrix_runner_interrupted_by_signal:${latchedSignal}`);
            } else if (raced.code !== 0) {
              recordFailure(`matrix_runner_failed:exit=${String(raced.code)} signal=${String(raced.signal)}`);
            } else {
              log("matrix runner passed");
            }
          }
          // Ensure process exited before post-run scan.
          if (proc.exitCode === null && proc.signalCode === null) {
            await Promise.race([proc.exited, Bun.sleep(2000)]);
          }
        } catch (err) {
          matrixRunnerResult.error = err instanceof Error ? err.message : String(err);
          recordFailure(`matrix_runner_spawn_failed:${matrixRunnerResult.error}`);
        } finally {
          activeMatrixRunnerProc = null;
          activeMatrixRunnerPgid = null;
        }
        // Post-run evidence: confirm runner process group has no remaining members (bounded check).
        try {
          if (runnerPgid) {
            const check = Bun.spawnSync(["ps", "-eo", "pid=,pgid="], { stdout: "pipe", stderr: "pipe", timeout: 2000 });
            if (check.exitCode === 0) {
              const remaining = check.stdout.toString().split(/\n/).map((l) => l.trim()).filter(Boolean).filter((l) => {
                const parts = l.trim().split(/\s+/);
                return Number(parts[1]) === runnerPgid;
              });
              matrixRunnerResult.processGroupKillEvidence = `${matrixRunnerResult.processGroupKillEvidence ?? ""} post_run_group_remaining=${remaining.length}`.trim();
              if (remaining.length > 0) {
                recordFailure(`matrix_runner_group_remaining:${remaining.length}`);
                // Best-effort final kill to avoid orphaning descendants.
                try { process.kill(-runnerPgid, "SIGKILL"); } catch { /* ignore */ }
              }
            } else {
              matrixRunnerResult.processGroupKillEvidence = `${matrixRunnerResult.processGroupKillEvidence ?? ""} post_run_group_scan_failed`.trim();
              recordFailure("matrix_runner_post_run_group_scan_failed");
            }
          }
        } catch (err) {
          matrixRunnerResult.processGroupKillEvidence = `${matrixRunnerResult.processGroupKillEvidence ?? ""} post_run_group_scan_error=${err instanceof Error ? err.message : String(err)}`.trim();
        }
        writeJson(join(evidenceDir, "matrix-runner-result.json"), matrixRunnerResult);
      } else if (matrixRunner && cleanupFailed) {
        matrixRunnerResult.error = "skipped_due_to_prior_failure";
        writeJson(join(evidenceDir, "matrix-runner-result.json"), matrixRunnerResult);
      }

      // Always attempt explicit SHUTDOWN for normal success/failure paths.
      await requestShutdown(keeper, cleanupFailed ? "post_health_or_matrix_failure" : "normal_completion");
    }
  }

  // If keeper exited early without ready/cleanup result (crash after ready), fail closed.
  if (keeperExitObserved && !cleanupResult) {
    recordFailure("keeper_exited_without_cleanup_result");
  }

  // Wait boundedly for keeper exit. Never signal keeper.
  const exitWaitStart = Date.now();
  while (!keeperExitObserved && Date.now() - exitWaitStart < SHUTDOWN_WAIT_MS) {
    await Bun.sleep(50);
  }
  if (!keeperExitObserved) {
    recordFailure("keeper_exit_timeout");
    // No external kill fallback. Preserve evidence and fail closed.
  }

  // Give streams a moment to flush after process exit.
  await Bun.sleep(200);

  const portPost = verifyPortReleasedFailClosed(PORT);
  if (!portPost.ok) recordFailure(`port_not_released:${portPost.reason}`);

  // Verify evidence files exist and are distinct.
  const wranglerStdout = join(evidenceDir, "wrangler.stdout.log");
  const wranglerStderr = join(evidenceDir, "wrangler.stderr.log");
  const separateLogs = wranglerStdout !== wranglerStderr;
  const stdoutExists = existsSync(wranglerStdout);
  const stderrExists = existsSync(wranglerStderr);
  if (!separateLogs || !stdoutExists || !stderrExists) {
    recordFailure(`log_evidence_missing:separate=${String(separateLogs)} stdout=${String(stdoutExists)} stderr=${String(stderrExists)}`);
  }

  const diagnostics = {
    cleanupFailed,
    latchedSignal,
    latchedExitCode,
    keeperExitObserved,
    keeperExitCode,
    keeperSignalCode,
    shutdownRequested,
    shutdownSent,
    shutdownSendError,
    disconnectAfterSendFailure,
    readyPayload,
    initFail,
    cleanupResult,
    portPost,
    evidence: {
      tmpSmokeDir,
      evidenceDir,
      wranglerStdout,
      wranglerStderr,
      stdoutExists,
      stderrExists,
    },
    matrixRunnerResult,
    finishedAt: new Date().toISOString(),
  };
  writeJson(cleanupDiagnosticsPath, diagnostics);

  // Determine cleanup outcome.
  // Evidence available: cleanupResult (pre-kill checks), watchdog READY, watchdog PID,
  // watchdog intent marker file (pre-signal, not proof of kill), keeper exit signal,
  // port release, group/log evidence.
  // Limitation: watchdog is spawned by Keeper (grandchild of Supervisor), so Supervisor
  // cannot obtain watchdog exit status. A successful kill -KILL 0 kills watchdog too.
  // keeperSignalCode===SIGKILL proves Keeper was SIGKILLed but not that watchdog originated it.
  // Therefore this architecture cannot defensibly attribute cleanup to watchdog-originated SIGKILL.
  // Smallest architectural change for reliable success reporting: run watchdog as a direct
  // Supervisor-observed child that signals keeper's group via a mechanism not using captured
  // numeric PID/PGID (requires OS-assisted group targeting or kernel-supported primitive);
  // absent that, retain unknown.
  const watchdogIntentMarkerPath = join(evidenceDir, "watchdog-sigkill-intent.marker");
  const watchdogIntentMarkerExists = existsSync(watchdogIntentMarkerPath);
  type CleanupOutcome = "success" | "failed" | "unknown";
  let cleanupOutcome: CleanupOutcome = "unknown" as CleanupOutcome;
  if (cleanupFailed) {
    cleanupOutcome = "failed";
  } else if (!keeperExitObserved) {
    cleanupOutcome = "unknown";
    recordFailure("cleanup_outcome_unknown_keeper_not_observed");
  } else if (!cleanupResult) {
    cleanupOutcome = "failed";
    recordFailure("cleanup_outcome_failed_missing_cleanup_result");
  } else if (cleanupResult.cleanupFailed) {
    cleanupOutcome = "failed";
  } else if (cleanupResult.watchdogReady !== true) {
    cleanupOutcome = "failed";
    recordFailure("cleanup_outcome_failed_watchdog_not_ready");
  } else if (keeperSignalCode !== "SIGKILL") {
    cleanupOutcome = "failed";
    recordFailure(`cleanup_outcome_failed_keeper_not_sigkilled:code=${String(keeperExitCode)} signal=${String(keeperSignalCode)}`);
  } else {
    // All circumstantial evidence present (pre-kill checks ok, intent marker may exist,
    // keeper SIGKILLed, port/logs ok) BUT watchdog origin cannot be independently proven.
    cleanupOutcome = "unknown";
    recordFailure("cleanup_outcome_unknown_watchdog_origin_unproven");
  }

  const diagnosticsExtra = { watchdogIntentMarkerPath, watchdogIntentMarkerExists };

  const diagnosticsFinal = {
    ...diagnostics,
    ...diagnosticsExtra,
    cleanupOutcome,
    cleanupFailed,
  };
  writeJson(cleanupDiagnosticsPath, diagnosticsFinal);

  // Preserve evidence on any unsuccessful or unknown outcome.
  const outcomeIsSuccess = (o: "success" | "failed" | "unknown"): boolean => o === "success";
  if (outcomeIsSuccess(cleanupOutcome)) {
    try {
      rmSync(tmpSmokeDir, { recursive: true, force: false });
    } catch (err) {
      recordFailure(`tmp_smoke_dir_remove_failed:${err instanceof Error ? err.message : String(err)}`);
      writeJson(cleanupDiagnosticsPath, { ...diagnosticsFinal, cleanupFailed, cleanupOutcome: "failed", postRemoveFailure: true });
    }
  } else {
    log(`preserving evidence: ${evidenceDir}`);
    log(`preserving tmp smoke dir: ${tmpSmokeDir}`);
  }

  const finalExit = latchedExitCode ?? (outcomeIsSuccess(cleanupOutcome) ? 0 : 1);
  log(`done exit=${finalExit} cleanupOutcome=${cleanupOutcome} cleanupFailed=${String(cleanupFailed)}`);
  process.exit(finalExit);
}

export { resolveTrustedMatrixRunner, parseSupervisorArgs, isPathWithin };

if (import.meta.main) {
  main().catch((err) => {
    const msg = err instanceof Error ? `${err.stack ?? err.message}` : String(err);
    console.error(`[supervisor] fatal: ${msg}`);
    process.exit(1);
  });
}
