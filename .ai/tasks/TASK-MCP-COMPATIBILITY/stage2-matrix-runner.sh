#!/bin/sh
set -eu

TARGET_BASE_URL=""
EVIDENCE_DIR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --target-base-url) TARGET_BASE_URL="$2"; shift 2;;
    --evidence-dir) EVIDENCE_DIR="$2"; shift 2;;
    *) echo "unknown arg: $1" >&2; exit 2;;
  esac
done
TARGET_BASE_URL="${TARGET_BASE_URL:-${STAGE2_TARGET_BASE_URL:-}}"
EVIDENCE_DIR="${EVIDENCE_DIR:-${STAGE2_EVIDENCE_DIR:-}}"
if [ -z "$TARGET_BASE_URL" ] || [ -z "$EVIDENCE_DIR" ]; then
  echo "missing TARGET_BASE_URL or EVIDENCE_DIR" >&2
  exit 2
fi

REQ_DIR="$EVIDENCE_DIR/matrix-requests"
mkdir -p "$REQ_DIR"
SUMMARY="$EVIDENCE_DIR/matrix-summary.tsv"
printf 'id\tcurl_exit\tstatus\texpected\tpass\tnote\n' > "$SUMMARY"
FAILS=0

record() {
  id="$1"; curl_exit="$2"; status="$3"; expected="$4"; pass="$5"; note="$6"
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$id" "$curl_exit" "$status" "$expected" "$pass" "$note" >> "$SUMMARY"
  if [ "$pass" != "yes" ]; then FAILS=$((FAILS+1)); echo "FAIL $id expected=$expected got=$status curl=$curl_exit $note" >&2; else echo "PASS $id status=$status"; fi
}

run_case() {
  id="$1"; expected="$2"; acao_rule="$3"; method="$4"; url="$5"; shift 5
  hdr_file="$REQ_DIR/${id}.headers.txt"
  body_file="$REQ_DIR/${id}.body.txt"
  meta_file="$REQ_DIR/${id}.meta.txt"
  raw_file="$REQ_DIR/${id}.raw.txt"
  err_file="$REQ_DIR/${id}.stderr.txt"
  # remaining args are extra curl args (headers/data) - passed through safely
  echo "curl -sS -i --path-as-is --max-time 5 -X $method $url $*" > "$REQ_DIR/${id}.curl.txt"
  set +e
  out=$(curl -sS -i --path-as-is --max-time 5 -X "$method" "$url" "$@" 2>"$err_file")
  curl_exit=$?
  set -e
  printf '%s' "$out" > "$raw_file"
  http_code=$(printf '%s' "$out" | head -n 1 | awk '{print $2}')
  awk 'BEGIN{h=1} h{print} /^\r?$/{if(h){h=0; next}} !h{print > body}' body="$body_file" "$raw_file" > "$hdr_file" || true
  printf 'id=%s\ncurl_exit=%s\nstatus=%s\nexpected=%s\nacao_rule=%s\nurl=%s\n' "$id" "$curl_exit" "$http_code" "$expected" "$acao_rule" "$url" > "$meta_file"
  pass="no"; note=""
  if [ "$curl_exit" != "0" ]; then note="curl_exit"; fi
  if [ "$http_code" = "$expected" ]; then pass="yes"; else note="status_mismatch"; fi
  if [ "$acao_rule" = "no" ]; then
    if grep -qi '^access-control-allow-origin:' "$hdr_file"; then pass="no"; note="${note}${note:+,}unexpected_acao"; fi
  elif [ "${acao_rule#present:}" != "$acao_rule" ]; then
    want="${acao_rule#present:}"
    if ! grep -qi "^access-control-allow-origin: ${want}" "$hdr_file"; then pass="no"; note="${note}${note:+,}missing_acao"; fi
  fi
  if [ "$curl_exit" != "0" ]; then pass="no"; fi
  record "$id" "$curl_exit" "${http_code:-none}" "$expected" "$pass" "$note"
}

P500="/v1/%$(printf '25%.0s' $(seq 1 499))6dcp"
P2000="/v1/%$(printf '25%.0s' $(seq 1 1999))6dcp"
echo "P500_len=${#P500}" > "$EVIDENCE_DIR/path-assertions.txt"
echo "P2000_len=${#P2000}" >> "$EVIDENCE_DIR/path-assertions.txt"
if [ ${#P500} -ne 1007 ]; then echo "P500 length bad: ${#P500}" >> "$EVIDENCE_DIR/path-assertions.txt"; FAILS=$((FAILS+1)); fi
if [ ${#P2000} -ne 4007 ]; then echo "P2000 length bad: ${#P2000}" >> "$EVIDENCE_DIR/path-assertions.txt"; FAILS=$((FAILS+1)); fi

run_case W1 200 any GET "$TARGET_BASE_URL/v1/health"
run_case W2 204 present:https://app.postinger.id OPTIONS "$TARGET_BASE_URL/v1/health" -H "Origin: https://app.postinger.id" -H "Access-Control-Request-Method: GET"
run_case W3 403 no POST "$TARGET_BASE_URL/v1/mcp" -H "Origin: https://evil.example" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"initialize"}'
run_case W4 403 no OPTIONS "$TARGET_BASE_URL/v1/mcp" -H "Origin: https://evil.example" -H "Access-Control-Request-Method: POST"
run_case W5 204 present:https://app.postinger.id OPTIONS "$TARGET_BASE_URL/v1/mcp" -H "Origin: https://app.postinger.id" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: Content-Type, Authorization, MCP-Protocol-Version"
run_case W6 401 present:https://app.postinger.id POST "$TARGET_BASE_URL/v1/mcp" -H "Origin: https://app.postinger.id" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"initialize"}'

run_case W7-untrusted 403 no POST "$TARGET_BASE_URL/v1/%256dcp" -H "Origin: https://evil.example"
run_case W7-trusted 404 any POST "$TARGET_BASE_URL/v1/%256dcp" -H "Origin: https://app.postinger.id"
run_case W8a-untrusted 403 no POST "$TARGET_BASE_URL/v1/%25252525256dcp" -H "Origin: https://evil.example"
run_case W8a-trusted 404 any POST "$TARGET_BASE_URL/v1/%25252525256dcp" -H "Origin: https://app.postinger.id"
run_case W8b-untrusted 403 no POST "$TARGET_BASE_URL${P500}" -H "Origin: https://evil.example"
run_case W8b-trusted 404 any POST "$TARGET_BASE_URL${P500}" -H "Origin: https://app.postinger.id"
run_case W8c-untrusted 403 no POST "$TARGET_BASE_URL${P2000}" -H "Origin: https://evil.example"
run_case W8c-trusted 404 any POST "$TARGET_BASE_URL${P2000}" -H "Origin: https://app.postinger.id"
run_case W9-untrusted 403 no POST "$TARGET_BASE_URL/v1/mcp/tools" -H "Origin: https://evil.example"
run_case W9-trusted 404 any POST "$TARGET_BASE_URL/v1/mcp/tools" -H "Origin: https://app.postinger.id"
run_case W10a-untrusted 403 no POST "$TARGET_BASE_URL/v1/./mcp" -H "Origin: https://evil.example"
run_case W10a-trusted 401 present:https://app.postinger.id POST "$TARGET_BASE_URL/v1/./mcp" -H "Origin: https://app.postinger.id"
run_case W10b-untrusted 403 no POST "$TARGET_BASE_URL/v1/%2e/mcp" -H "Origin: https://evil.example"
run_case W10b-trusted 401 present:https://app.postinger.id POST "$TARGET_BASE_URL/v1/%2e/mcp" -H "Origin: https://app.postinger.id"
run_case W10c-untrusted 403 no POST "$TARGET_BASE_URL/v1/%2e%2e/v1/mcp" -H "Origin: https://evil.example"
run_case W10c-trusted 401 present:https://app.postinger.id POST "$TARGET_BASE_URL/v1/%2e%2e/v1/mcp" -H "Origin: https://app.postinger.id"
run_case W10d-untrusted 403 no POST "$TARGET_BASE_URL/v1/%252e/mcp" -H "Origin: https://evil.example"
run_case W10d-trusted 404 any POST "$TARGET_BASE_URL/v1/%252e/mcp" -H "Origin: https://app.postinger.id"
run_case W12a-untrusted 403 no POST "$TARGET_BASE_URL/v1%252fmcp" -H "Origin: https://evil.example"
run_case W12a-trusted 404 any POST "$TARGET_BASE_URL/v1%252fmcp" -H "Origin: https://app.postinger.id"
run_case W12b-untrusted 403 no POST "$TARGET_BASE_URL/v1/mcp%252ftools" -H "Origin: https://evil.example"
run_case W12b-trusted 404 any POST "$TARGET_BASE_URL/v1/mcp%252ftools" -H "Origin: https://app.postinger.id"
run_case W13-untrusted 403 no POST "$TARGET_BASE_URL/v1/m%63p" -H "Origin: https://evil.example"
run_case W13-trusted 404 any POST "$TARGET_BASE_URL/v1/m%63p" -H "Origin: https://app.postinger.id"
run_case W14a-untrusted 403 no POST "$TARGET_BASE_URL/v1/mcp%zz" -H "Origin: https://evil.example"
run_case W14a-trusted 404 any POST "$TARGET_BASE_URL/v1/mcp%zz" -H "Origin: https://app.postinger.id"
run_case W14b-untrusted 403 no POST "$TARGET_BASE_URL/v1/%6dcp%00" -H "Origin: https://evil.example"
run_case W14b-trusted 404 any POST "$TARGET_BASE_URL/v1/%6dcp%00" -H "Origin: https://app.postinger.id"
run_case W11a 401 no GET "$TARGET_BASE_URL/v1/posts/%2561" -H "Origin: https://evil.example"
run_case W11b 401 no PATCH "$TARGET_BASE_URL/v1/posts/%2561" -H "Origin: https://evil.example"
run_case W11c 404 no GET "$TARGET_BASE_URL/v1/health%2Fcheck" -H "Origin: https://evil.example"

echo "FAILS=$FAILS" | tee "$EVIDENCE_DIR/matrix-result.txt"
if [ "$FAILS" -ne 0 ]; then exit 1; fi
exit 0
