#!/bin/sh
# OS-timed watchdog for smoke-keeper process group.
# Runs in the SAME process group/session as Keeper (no setsid).
# - ignores SIGTERM before READY
# - verifies OS sleep timer is started before READY
# - waits on /usr/bin/sleep (OS timer), not JS event loop
# - after deadline executes kill -KILL 0 (current process group)
# - no captured numeric PID/PGID for signaling

set -eu

SECONDS="${1:-}"
if [ -z "$SECONDS" ]; then
  echo "WATCHDOG_ERROR:missing_seconds" >&2
  exit 2
fi
case "$SECONDS" in
  ''|*[!0-9]*) echo "WATCHDOG_ERROR:invalid_seconds" >&2; exit 2 ;;
esac
if [ "$SECONDS" -le 0 ] 2>/dev/null; then
  echo "WATCHDOG_ERROR:invalid_seconds" >&2
  exit 2
fi

# Ignore SIGTERM so group-wide SIGTERM does not kill watchdog.
trap '' TERM

# Start OS sleep timer.
/usr/bin/sleep "$SECONDS" &
sleep_pid=$!

# Verify timer mechanism established before reporting readiness.
if ! kill -0 "$sleep_pid" 2>/dev/null; then
  echo "WATCHDOG_ERROR:sleep_not_running" >&2
  exit 2
fi
# Confirm OS sleep process is actually running (not a failed-exec zombie).
sleep_state=$(ps -o stat= -p "$sleep_pid" 2>/dev/null | tr -d ' ' || true)
sleep_comm=$(ps -o comm= -p "$sleep_pid" 2>/dev/null | tr -d ' ' || true)
case "$sleep_state" in
  Z*|"") echo "WATCHDOG_ERROR:sleep_not_running" >&2; exit 2 ;;
esac
case "$sleep_comm" in
  *sleep*) ;;
  *) echo "WATCHDOG_ERROR:sleep_not_running" >&2; exit 2 ;;
esac

echo READY

# Wait for OS timer. SIGTERM is ignored (inherited by sleep on Linux).
# Only a zero exit status means the requested sleep duration elapsed.
wait_status=0
wait "$sleep_pid" || wait_status=$?
if [ "$wait_status" -ne 0 ]; then
  # Nonzero/interrupted/abnormal wait: fail closed. Do NOT execute SIGKILL.
  echo "WATCHDOG_ERROR:sleep_wait_failed status=$wait_status" >&2
  exit 2
fi

# Confirm sleep process is no longer running before signaling.
if kill -0 "$sleep_pid" 2>/dev/null; then
  echo "WATCHDOG_ERROR:sleep_still_running_after_wait" >&2
  exit 2
fi

# Record intent before signaling (not proof of successful kill).
INTENT_MARKER="${2:-}"
if [ -n "$INTENT_MARKER" ]; then
  printf 'sigkill_intent=1\n' > "$INTENT_MARKER" || {
    echo "WATCHDOG_ERROR:intent_marker_write_failed" >&2
    exit 2
  }
fi

# Grace deadline elapsed successfully: signal current process group.
kill -KILL 0 || {
  echo "WATCHDOG_ERROR:sigkill_failed" >&2
  exit 2
}
