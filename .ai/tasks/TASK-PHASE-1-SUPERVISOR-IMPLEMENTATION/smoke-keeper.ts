/**
 * smoke-keeper.ts
 *
 * Keeper process for the Wrangler smoke test lifecycle.
 * - Runs as session/process-group leader (spawned via setsid by Supervisor).
 * - Spawns Wrangler in the same process group (no setsid).
 * - Owns cleanup via process.kill(0, ...) (own process group only).
 * - Uses an independent OS-level watchdog process for hard SIGKILL deadline.
 * - Communicates with Supervisor only via Bun IPC.
 *
 * No Node.js runtime. No external PID/PGID signaling.
 */

import { dirname, join } from "node:path";

type ProcessMember = {
  pid: number;
  ppid: number | null;
  pgid: number;
  sid: number | null;
  stat: string;
  comm: string;
  exeBasename: string | null;
  identity: string; // stable observational identity: pid:starttime when available, else pid-only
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

type IpcMessage =
  | { type: "READY"; keeperPid: number; keeperPgid: number; keeperSid: number; wranglerPid: number; wranglerPgid: number; wranglerSid: number }
  | { type: "INIT_FAIL"; reason: string }
  | {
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
      watchdogPid: number | null;
      cleanupFailed: boolean;
      cleanupReason: string | null;
    };

type InboundMessage = { type: "SHUTDOWN" };

type InitState = "PENDING" | "READY_SENT" | "INIT_FAILED";

interface KeeperIdentity {
  pid: number;
  pgid: number;
  sid: number;
}

interface WranglerExit {
  observed: boolean;
  exited: boolean;
  code: number | null;
  signal: string | null;
  error: string | null;
}

const GRACE_PERIOD_MS = 5000;
const PS_TIMEOUT_MS = 2000;
const WATCHDOG_READY_TIMEOUT_MS = 2000;
// Watchdog enforces the hard grace-period deadline independently of Keeper JS event loop.
const WATCHDOG_SECONDS = Math.ceil(GRACE_PERIOD_MS / 1000);

const WRANGLER_CONFIG = process.env.WRANGLER_CONFIG ?? "";
const TMP_SMOKE_DIR = process.env.TMP_SMOKE_DIR ?? "";
const EVIDENCE_DIR = process.env.EVIDENCE_DIR ?? "";
const SAFE_PATH = process.env.SAFE_PATH ?? "";
const PORT = parseInt(process.env.PORT ?? "8799", 10);

let initState: InitState = "PENDING";
let cleanupStarted = false;
let shutdownRequestedDuringInit = false;
let wranglerProc: ReturnType<typeof Bun.spawn> | null = null;
let wranglerExit: WranglerExit = {
  observed: false,
  exited: false,
  code: null,
  signal: null,
  error: null,
};
let watchdogReady = false;
let watchdogError: string | null = null;
let watchdogProc: ReturnType<typeof Bun.spawn> | null = null;

function log(msg: string): void {
  console.error(`[keeper] ${msg}`);
}

function sendIpc(msg: IpcMessage): void {
  try {
    const sender = (process as unknown as { send?: (m: unknown) => void }).send;
    if (typeof sender === "function") {
      sender(msg);
    } else {
      log("process.send unavailable; cannot send IPC message");
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(`IPC send failed (${msg.type}): ${message}`);
  }
}

function parsePsIds(stdout: string): KeeperIdentity | null {
  const line = stdout.trim().split(/\n/).map((s) => s.trim()).filter(Boolean)[0];
  if (!line) return null;
  const parts = line.trim().split(/\s+/);
  if (parts.length < 3) return null;
  const pid = Number(parts[0]);
  const pgid = Number(parts[1]);
  const sid = Number(parts[2]);
  if (!Number.isInteger(pid) || !Number.isInteger(pgid) || !Number.isInteger(sid)) return null;
  return { pid, pgid, sid };
}

function getIdentity(targetPid: number): { ok: true; id: KeeperIdentity } | { ok: false; reason: string } {
  const result = Bun.spawnSync(["ps", "-p", String(targetPid), "-o", "pid=,pgid=,sid="], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: PS_TIMEOUT_MS,
  });
  if (result.exitCode !== 0) {
    const stderr = result.stderr.toString().trim();
    return { ok: false, reason: `ps failed for pid ${targetPid}: exit=${String(result.exitCode)} stderr=${stderr}` };
  }
  const id = parsePsIds(result.stdout.toString());
  if (!id) {
    return { ok: false, reason: `ps returned unparseable identity for pid ${targetPid}: ${JSON.stringify(result.stdout.toString())}` };
  }
  return { ok: true, id };
}

async function readLineWithTimeout(stream: ReadableStream<Uint8Array> | null | undefined, timeoutMs: number): Promise<string | null> {
  if (!stream) return null;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      const chunk = await Promise.race([
        reader.read(),
        Bun.sleep(remaining).then(() => ({ timeout: true } as const)),
      ]);
      if ("timeout" in chunk) return null;
      if (chunk.done) return buf.length > 0 ? buf : null;
      buf += decoder.decode(chunk.value, { stream: true });
      const nl = buf.indexOf("\n");
      if (nl !== -1) return buf.slice(0, nl);
    }
    return null;
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
}

async function startWatchdog(): Promise<void> {
  const scriptDir = dirname(process.argv[1] ?? ".");
  const watchdogPath = process.env.WATCHDOG_PATH_OVERRIDE ?? join(scriptDir, "smoke-watchdog.sh");
  const intentMarker = join(EVIDENCE_DIR, "watchdog-sigkill-intent.marker");
  try {
    watchdogProc = Bun.spawn([
      "/bin/sh",
      watchdogPath,
      String(WATCHDOG_SECONDS),
      intentMarker,
    ], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env },
    });
  } catch (err) {
    watchdogReady = false;
    watchdogError = `watchdog spawn failed: ${err instanceof Error ? err.message : String(err)}`;
    log(watchdogError);
    return;
  }

  // Readiness must be established before group-wide SIGTERM.
  const line = await readLineWithTimeout(watchdogProc.stdout as ReadableStream<Uint8Array> | null, WATCHDOG_READY_TIMEOUT_MS);
  if (line?.trim() === "READY") {
    watchdogReady = true;
    watchdogError = null;
    log(`watchdog ready (pid=${watchdogProc.pid}, deadline=${WATCHDOG_SECONDS}s)`);
    return;
  }

  watchdogReady = false;
  const stderrText = await (async () => {
    try {
      const s = watchdogProc?.stderr;
      if (!s) return "";
      return await new Response(s as ReadableStream<Uint8Array>).text();
    } catch {
      return "";
    }
  })();
  watchdogError = `watchdog readiness not observed (got=${JSON.stringify(line)}, stderr=${JSON.stringify(stderrText.slice(0, 500))})`;
  log(watchdogError);
}

function safeBasename(value: string): string | null {
  const t = value.trim();
  if (!t) return null;
  const base = t.split("/").pop() ?? t;
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 64) : null;
}

function readProcStartTime(pid: number): string | null {
  // /proc/<pid>/stat field 22 (starttime). No cmdline/env exposure.
  const r = Bun.spawnSync(["/usr/bin/setsid", "sh", "-lc", `cut -d' ' -f22 /proc/${pid}/stat 2>/dev/null`], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: 500,
  });
  if (r.exitCode !== 0) return null;
  const v = r.stdout.toString().trim();
  return /^[0-9]+$/.test(v) ? v : null;
}

function getProcessIdentity(pid: number): { identity: string; identityQuality: "pid_starttime" | "pid_only" } {
  const st = readProcStartTime(pid);
  if (st) return { identity: `${pid}:${st}`, identityQuality: "pid_starttime" };
  return { identity: `pid:${pid}`, identityQuality: "pid_only" };
}

function classifySpawnFailure(result: ReturnType<typeof Bun.spawnSync>): "timeout" | "command_failure" {
  // Bun.spawnSync with timeout kills the child (observed: exitCode null, signalCode SIGTERM).
  if (result.exitCode === null) return "timeout";
  return "command_failure";
}

function psFailureReason(cmd: string[], result: ReturnType<typeof Bun.spawnSync>, kind: "timeout" | "command_failure"): string {
  const stderr = result.stderr.toString().trim().slice(0, 200);
  const exit = result.exitCode;
  const signal = (result as unknown as { signalCode?: string | null }).signalCode ?? null;
  return `${kind}:${cmd.join(" ")} exit=${String(exit)} signal=${String(signal)} stderr=${JSON.stringify(stderr)}`;
}

function listChildPids(parentPid: number): { ok: true; pids: number[] } | { ok: false; kind: "timeout" | "command_failure" | "parse_failure"; reason: string } {
  // Run in separate session so the scan subprocess itself is not counted as a keeper-group member.
  const cmd = ["/usr/bin/setsid", "ps", "--ppid", String(parentPid), "-o", "pid="];
  const result = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe", timeout: PS_TIMEOUT_MS });
  if (result.exitCode !== 0) {
    const stderr = result.stderr.toString().trim();
    const stdout = result.stdout.toString().trim();
    // procps `ps --ppid` returns exit 1 with empty output when no matching processes exist.
    // Treat only this narrow no-match shape as empty success; any stderr/non-empty stdout remains fail-closed.
    if (result.exitCode === 1 && stdout === "" && stderr === "") {
      return { ok: true, pids: [] };
    }
    const kind = classifySpawnFailure(result);
    return { ok: false, kind, reason: psFailureReason(cmd, result, kind) };
  }
  const out: number[] = [];
  for (const raw of result.stdout.toString().split(/\n/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!/^[0-9]+$/.test(trimmed)) {
      return { ok: false, kind: "parse_failure", reason: `parse_failure:ps --ppid malformed row: ${JSON.stringify(trimmed.slice(0, 80))}` };
    }
    const n = Number(trimmed);
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return { ok: true, pids: out };
}

function listGroupMembers(keeperPid: number, excludePids: Set<number>): { ok: true; members: ProcessMember[] } | { ok: false; kind: "timeout" | "command_failure" | "parse_failure"; reason: string } {
  // No args/cmdline/environ. Collect only minimal safe fields.
  // Run in separate session so the scan subprocess itself is not counted as a keeper-group member.
  const cmd = ["/usr/bin/setsid", "ps", "-eo", "pid=,ppid=,pgid=,sid=,stat=,comm="];
  const result = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe", timeout: PS_TIMEOUT_MS });
  if (result.exitCode !== 0) {
    const kind = classifySpawnFailure(result);
    return { ok: false, kind, reason: psFailureReason(cmd, result, kind) };
  }
  const members: ProcessMember[] = [];
  for (const raw of result.stdout.toString().split(/\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    // Fixed columns first 5, comm may contain spaces but we only keep a safe basename.
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
    if (!m) {
      return { ok: false, kind: "parse_failure", reason: `parse_failure:ps -eo malformed row: ${JSON.stringify(line.trim().slice(0, 120))}` };
    }
    const pid = Number(m[1]);
    const ppid = Number(m[2]);
    const pgid = Number(m[3]);
    const sid = Number(m[4]);
    const stat = (m[5] ?? "").slice(0, 16);
    const comm = safeBasename(m[6] ?? "") ?? "(unknown)";
    if (!Number.isInteger(pid) || !Number.isInteger(pgid)) {
      return { ok: false, kind: "parse_failure", reason: `parse_failure:ps -eo numeric parse: ${JSON.stringify(line.trim().slice(0, 120))}` };
    }
    if (pgid === keeperPid && pid !== keeperPid && !excludePids.has(pid)) {
      const ident = getProcessIdentity(pid);
      const exe = Bun.spawnSync(["/usr/bin/setsid", "sh", "-lc", `readlink -f /proc/${pid}/exe 2>/dev/null | xargs -r basename 2>/dev/null`], {
        stdout: "pipe", stderr: "pipe", timeout: 500,
      });
      const exeBasename = exe.exitCode === 0 ? safeBasename(exe.stdout.toString()) : null;
      members.push({
        pid,
        ppid: Number.isInteger(ppid) ? ppid : null,
        pgid,
        sid: Number.isInteger(sid) ? sid : null,
        stat,
        comm,
        exeBasename,
        identity: ident.identity,
        identityQuality: ident.identityQuality,
      });
    }
  }
  return { ok: true, members };
}

async function observeWranglerExit(timeoutMs: number): Promise<WranglerExit> {
  if (!wranglerProc) {
    return { observed: true, exited: false, code: null, signal: null, error: "wrangler_not_spawned" };
  }
  const proc = wranglerProc;
  const raced = await Promise.race([
    proc.exited.then((code) => ({ kind: "exit" as const, code })),
    Bun.sleep(timeoutMs).then(() => ({ kind: "timeout" as const })),
  ]);
  if (raced.kind === "timeout") {
    return { observed: false, exited: false, code: null, signal: null, error: "wrangler_exit_not_observed_before_timeout" };
  }
  const signal = proc.signalCode;
  return {
    observed: true,
    exited: true,
    code: typeof raced.code === "number" ? raced.code : null,
    signal: typeof signal === "string" && signal.length > 0 ? signal : null,
    error: null,
  };
}

async function beginCleanup(reason: string): Promise<void> {
  if (cleanupStarted) return;
  cleanupStarted = true;
  log(`cleanup started: ${reason}`);

  // 1) Start independent OS-level watchdog BEFORE SIGTERM.
  await startWatchdog();

  // 2) If watchdog is not ready we cannot guarantee a hard deadline.
  //    Fail closed: record limitation, still attempt best-effort SIGTERM,
  //    but report cleanup failure.
  const watchdogGuaranteeMissing = !watchdogReady;

  // 3) Send SIGTERM to own process group (Keeper survives via handler).
  try {
    process.kill(0, "SIGTERM");
    log("sent SIGTERM to own process group");
  } catch (err) {
    log(`SIGTERM to process group failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 4) Observe wrangler exit (bounded). This is observation only; watchdog owns hard deadline.
  const we = await observeWranglerExit(GRACE_PERIOD_MS);
  wranglerExit = we;

  // 5) Check for remaining non-keeper group members (exclude watchdog and its children).
  // Capture only minimal, sanitized member identity (no cmdline/args/env). Scan failures are explicit.
  const exclude = new Set<number>();
  let watchdogChildScanError: string | null = null;
  if (watchdogProc?.pid) {
    exclude.add(watchdogProc.pid);
    const children = listChildPids(watchdogProc.pid);
    if (children.ok) {
      for (const child of children.pids) exclude.add(child);
    } else {
      watchdogChildScanError = children.reason;
      log(`watchdog child scan failed: ${children.reason}`);
    }
  }

  const scanGroup = (): ProcessScan => {
    const at = new Date().toISOString();
    const memberScan = listGroupMembers(process.pid, exclude);
    if (memberScan.ok) {
      return { at, ok: true, kind: memberScan.members.length === 0 ? "empty" : "ok", members: memberScan.members, error: null, incomplete: false };
    }
    return { at, ok: false, kind: memberScan.kind, members: [], error: memberScan.reason, incomplete: true };
  };

  const initialScan = scanGroup();
  let finalScan: ProcessScan = initialScan;
  // One bounded re-scan only when initial scan was positive and complete.
  // Preserve the initial positive observation regardless of final outcome.
  if (initialScan.ok && initialScan.members.length > 0) {
    await Bun.sleep(250);
    finalScan = scanGroup();
  }

  const initialMembers = initialScan.ok ? initialScan.members : [];
  const finalMembers = finalScan.ok ? finalScan.members : [];
  const finalIds = new Set(finalMembers.map((m) => m.identity));
  const transientMembersObserved = initialScan.ok
    ? initialMembers.filter((m) => !finalIds.has(m.identity))
    : [];
  const initialPositive = initialScan.ok && initialMembers.length > 0;
  const finalPositive = finalScan.ok && finalMembers.length > 0;
  const anyPositive = initialPositive || finalPositive;
  const scanIncomplete = !initialScan.ok || !finalScan.ok || watchdogChildScanError !== null;
  const groupScanError = [initialScan.error ? `initial:${initialScan.error}` : null, finalScan !== initialScan && finalScan.error ? `final:${finalScan.error}` : null, watchdogChildScanError ? `watchdog_children:${watchdogChildScanError}` : null].filter(Boolean).join("; ") || null;
  const nonKeeperMembersRemaining = finalScan.ok ? finalMembers.length : (initialScan.ok ? initialMembers.length : null);

  const wranglerWasSpawned = wranglerProc !== null;
  const graceTimedOut = wranglerWasSpawned && !we.exited;
  const wranglerExitUnknown = wranglerWasSpawned && (!we.observed || we.error !== null);
  const groupScanFailed = scanIncomplete;
  const membersRemain = anyPositive;
  const cleanupFailed = watchdogGuaranteeMissing || graceTimedOut || wranglerExitUnknown || groupScanFailed || membersRemain;
  const cleanupReason = cleanupFailed
    ? [
        watchdogGuaranteeMissing ? `watchdog_not_ready:${watchdogError ?? "unknown"}` : null,
        graceTimedOut ? "wrangler_grace_timeout" : null,
        wranglerExitUnknown ? `wrangler_exit_unknown:${we.error ?? "unknown"}` : null,
        groupScanFailed ? `group_scan_failed:${groupScanError ?? "unknown"}` : null,
        initialPositive ? `initial_group_members_remaining:${initialMembers.length}` : null,
        finalPositive && finalScan !== initialScan ? `final_group_members_remaining:${finalMembers.length}` : null,
        finalPositive && finalScan === initialScan ? `group_members_remaining:${finalMembers.length}` : null,
        transientMembersObserved.length > 0 ? `transient_group_members_observed:${transientMembersObserved.length}` : null,
      ].filter(Boolean).join(";")
    : null;

  // 6) Report result (best effort). Failure does NOT cancel watchdog.
  sendIpc({
    type: "CLEANUP_RESULT",
    wranglerExited: we.exited,
    wranglerExitCode: we.code,
    wranglerSignalCode: we.signal,
    wranglerExitObserved: we.observed,
    wranglerExitObservationError: we.error,
    graceTimedOut,
    nonKeeperMembersRemaining,
    initialNonKeeperMembers: initialMembers,
    finalNonKeeperMembers: finalMembers,
    transientMembersObserved,
    initialScan,
    finalScan,
    watchdogChildScanError,
    groupScanError,
    watchdogReady,
    watchdogError,
    watchdogPid: watchdogProc?.pid ?? null,
    cleanupFailed,
    cleanupReason,
  });

  // 7) Do not exit early. If watchdog is ready it will SIGKILL the group at deadline.
  //    If watchdog is not ready, exit nonzero after a bounded wait so Supervisor can reap us.
  if (!watchdogReady) {
    log("watchdog not ready; exiting nonzero without claiming guaranteed deadline");
    await Bun.sleep(250);
    process.exit(1);
  }

  // Keep process alive; watchdog enforces hard deadline independently.
  // If watchdog exits unexpectedly (e.g. SIGKILL threw) we detect it here.
  if (watchdogProc) {
    const wd = watchdogProc;
    const watchdogExitOrTimeout = await Promise.race([
      wd.exited.then((code) => ({ kind: "watchdog_exited" as const, code, signal: wd.signalCode })),
      Bun.sleep(WATCHDOG_SECONDS * 1000 + 5000).then(() => ({ kind: "timeout" as const })),
    ]);
    if (watchdogExitOrTimeout.kind === "watchdog_exited") {
      log(`watchdog exited unexpectedly before group kill: code=${String(watchdogExitOrTimeout.code)} signal=${String(watchdogExitOrTimeout.signal)}`);
      process.exit(1);
    }
  } else {
    await Bun.sleep(WATCHDOG_SECONDS * 1000 + 5000);
  }
  // If we are still alive here, watchdog failed to kill group; report fail-closed.
  log("watchdog deadline elapsed but keeper still alive; exiting nonzero");
  process.exit(1);
}

async function main(): Promise<void> {
  // Register IPC/disconnect handlers BEFORE async initialization.
  process.on("message", (raw: unknown) => {
    const msg = raw as Partial<InboundMessage> | null;
    if (msg?.type === "SHUTDOWN") {
      if (initState === "PENDING") {
        shutdownRequestedDuringInit = true;
        log("SHUTDOWN received during init");
        // Do not launch Wrangler; converge on cleanup transition.
        void beginCleanup("shutdown_during_init");
        return;
      }
      void beginCleanup("shutdown_ipc");
    }
  });

  process.on("disconnect", () => {
    log("IPC disconnected");
    void beginCleanup("ipc_disconnect");
  });

  // Keep Keeper alive during group-wide SIGTERM grace period.
  process.on("SIGTERM", () => {
    log("received SIGTERM (ignored; watchdog owns hard deadline)");
  });

  // Validate required env.
  if (!WRANGLER_CONFIG || !TMP_SMOKE_DIR || !EVIDENCE_DIR || !SAFE_PATH) {
    const reason = "missing required env (WRANGLER_CONFIG/TMP_SMOKE_DIR/EVIDENCE_DIR/SAFE_PATH)";
    initState = "INIT_FAILED";
    sendIpc({ type: "INIT_FAIL", reason });
    log(reason);
    process.exit(1);
  }

  // Verify own identity (must be session/process-group leader).
  const self = getIdentity(process.pid);
  if (!self.ok) {
    const reason = "reason" in self ? self.reason : "unknown_identity_failure";
    initState = "INIT_FAILED";
    sendIpc({ type: "INIT_FAIL", reason });
    log(reason);
    process.exit(1);
  }
  if (self.id.pid !== self.id.pgid || self.id.pid !== self.id.sid) {
    const reason = `keeper identity not leader: pid=${self.id.pid} pgid=${self.id.pgid} sid=${self.id.sid}`;
    initState = "INIT_FAILED";
    sendIpc({ type: "INIT_FAIL", reason });
    log(reason);
    process.exit(1);
  }

  // Yield once so an already-queued SHUTDOWN/disconnect IPC can be processed before spawn.
  await Bun.sleep(0);

  // If shutdown arrived during init before spawn, do not launch Wrangler.
  if (shutdownRequestedDuringInit || cleanupStarted) {
    log("shutdown requested before wrangler spawn; not launching wrangler");
    return;
  }

  // Spawn Wrangler in same process group (no setsid).
  const wranglerStdout = `${EVIDENCE_DIR}/wrangler.stdout.log`;
  const wranglerStderr = `${EVIDENCE_DIR}/wrangler.stderr.log`;
  const wranglerTsconfig = process.env.WRANGLER_TSCONFIG ?? "";
  try {
    const wranglerArgs = [
      "bunx",
      "wrangler",
      "dev",
      "--config",
      WRANGLER_CONFIG,
      ...(wranglerTsconfig ? ["--tsconfig", wranglerTsconfig] : []),
      "--persist-to",
      `${TMP_SMOKE_DIR}/state`,
      "--ip",
      "127.0.0.1",
      "--port",
      String(PORT),
      "--show-interactive-dev-session",
      "false",
    ];
    wranglerProc = Bun.spawn(wranglerArgs, {
      cwd: TMP_SMOKE_DIR,
      env: {
        PATH: SAFE_PATH,
        HOME: `${TMP_SMOKE_DIR}/home`,
        XDG_CONFIG_HOME: `${TMP_SMOKE_DIR}/xdg-config`,
        XDG_CACHE_HOME: `${TMP_SMOKE_DIR}/xdg-cache`,
        TMPDIR: `${TMP_SMOKE_DIR}/tmp`,
        WRANGLER_SEND_METRICS: "false",
      },
      stdin: "ignore",
      stdout: Bun.file(wranglerStdout),
      stderr: Bun.file(wranglerStderr),
    });
  } catch (err) {
    const reason = `wrangler spawn failed: ${err instanceof Error ? err.message : String(err)}`;
    initState = "INIT_FAILED";
    sendIpc({ type: "INIT_FAIL", reason });
    log(reason);
    process.exit(1);
  }

  // If shutdown arrived during spawn window, do not report READY; cleanup.
  if (shutdownRequestedDuringInit || cleanupStarted) {
    log("shutdown requested after wrangler spawn; skipping READY");
    return;
  }

  // Verify wrangler identity and same group.
  const wranglerId = getIdentity(wranglerProc.pid);
  if (!wranglerId.ok) {
    const reason = "reason" in wranglerId ? wranglerId.reason : "unknown_identity_failure";
    initState = "INIT_FAILED";
    sendIpc({ type: "INIT_FAIL", reason });
    log(reason);
    await beginCleanup("wrangler_identity_failed");
    return;
  }
  if (wranglerId.id.pgid !== process.pid || wranglerId.id.sid !== process.pid) {
    const reason = `wrangler not in keeper group: wrangler pid=${wranglerId.id.pid} pgid=${wranglerId.id.pgid} sid=${wranglerId.id.sid} keeperPid=${process.pid}`;
    initState = "INIT_FAILED";
    sendIpc({ type: "INIT_FAIL", reason });
    log(reason);
    await beginCleanup("wrangler_group_mismatch");
    return;
  }

  // Confirm wrangler not already exited.
  const earlyExit = await Promise.race([
    wranglerProc.exited.then((code) => ({ exited: true as const, code })),
    Bun.sleep(50).then(() => ({ exited: false as const })),
  ]);
  if (earlyExit.exited) {
    const reason = `wrangler exited prematurely: code=${String(earlyExit.code)} signal=${String(wranglerProc.signalCode)}`;
    initState = "INIT_FAILED";
    sendIpc({ type: "INIT_FAIL", reason });
    log(reason);
    await beginCleanup("wrangler_early_exit");
    return;
  }

  if (shutdownRequestedDuringInit || cleanupStarted) {
    log("shutdown requested before READY; skipping READY");
    return;
  }

  initState = "READY_SENT";
  sendIpc({
    type: "READY",
    keeperPid: self.id.pid,
    keeperPgid: self.id.pgid,
    keeperSid: self.id.sid,
    wranglerPid: wranglerId.id.pid,
    wranglerPgid: wranglerId.id.pgid,
    wranglerSid: wranglerId.id.sid,
  });
  log(`READY sent (keeper=${self.id.pid} wrangler=${wranglerId.id.pid})`);
}

export { classifySpawnFailure, psFailureReason, listChildPids, listGroupMembers, scanGroupForTest };
function scanGroupForTest(keeperPid: number, excludePids: Set<number>): ProcessScan {
  const at = new Date().toISOString();
  const memberScan = listGroupMembers(keeperPid, excludePids);
  if (memberScan.ok) {
    return { at, ok: true, kind: memberScan.members.length === 0 ? "empty" : "ok", members: memberScan.members, error: null, incomplete: false };
  }
  return { at, ok: false, kind: memberScan.kind, members: [], error: memberScan.reason, incomplete: true };
}

if (import.meta.main) {
  main().catch((err) => {
    const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log(`fatal: ${reason}`);
    try { sendIpc({ type: "INIT_FAIL", reason: `keeper_fatal:${reason}` }); } catch { /* ignore */ }
    process.exit(1);
  });
}
