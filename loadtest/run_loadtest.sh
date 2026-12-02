#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

usage() {
  echo "Usage: $0 <v0|v1|v2|v3|v4> <RUN_LABEL>" >&2
  echo "Optional: BASE_URL, SAFETY_TIMEOUT (default 300s), K6_PROMETHEUS_RW=true, K6_PROMETHEUS_RW_SERVER_URL" >&2
  exit 2
}

[[ $# -eq 2 ]] || usage
VERSION_LABEL="$1"
RUN_LABEL="$2"

case "$VERSION_LABEL" in
  v0|v1|v2|v3|v4) ;;
  *) echo "ERROR: version must be v0, v1, v2, v3, or v4." >&2; exit 2 ;;
esac

COMPOSE_FILE="${COMPOSE_FILE:-$ROOT_DIR/$VERSION_LABEL/docker-compose.yml}"
if [[ ! -f "$COMPOSE_FILE" ]]; then
  echo "ERROR: Compose file not found: $COMPOSE_FILE" >&2
  exit 1
fi

BASE_COMPOSE=(docker compose -p "workshop-$VERSION_LABEL" --env-file "$ROOT_DIR/.env" -f "$COMPOSE_FILE")
COMPOSE=("${BASE_COMPOSE[@]}")
ENTRY_SERVICE="${ENTRY_SERVICE:-nginx}"
TARGET_HOST="${TARGET_HOST:-nginx}"
if [[ "$VERSION_LABEL" == "v0" ]]; then
  ENTRY_SERVICE="app"
  TARGET_HOST="app"
fi

SAFETY_TIMEOUT="${SAFETY_TIMEOUT:-300s}"
TEST_MODE="${TEST_MODE:-}"
BASE_URL="${BASE_URL:-http://${TARGET_HOST}:80}"
if [[ "$VERSION_LABEL" == "v0" && -z "${BASE_URL_OVERRIDE:-}" && "${BASE_URL:-}" == "http://${TARGET_HOST}:80" ]]; then
  BASE_URL="http://app:3000"
fi

SAFE_RUN_LABEL="$(printf '%s' "$RUN_LABEL" | tr -cs '[:alnum:]_.-' '_')"
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="$ROOT_DIR/artifacts/loadtest/$VERSION_LABEL/$RUN_ID"
mkdir -p "$OUT_DIR"
STATS_CSV="$OUT_DIR/docker-stats.csv"
STOP_SAMPLER="$OUT_DIR/.stop_sampler"
STATS_PID=""

BROWSER_ACCESS="${BROWSER_ACCESS:-true}"
KEEP_BROWSER_ACCESS="${KEEP_BROWSER_ACCESS:-false}"
BROWSER_OVERRIDE="$OUT_DIR/browser.override.yml"
if [[ "$BROWSER_ACCESS" == "true" && "$VERSION_LABEL" == "v0" ]]; then
  BROWSER_HOST_PORT="${BROWSER_PORT:-3000}"
  BROWSER_CONTAINER_PORT=3000
  BROWSER_URL="http://localhost:$BROWSER_HOST_PORT"
  # This file is run-scoped. The base Compose file is never modified.
  printf 'services:\n  %s:\n    ports:\n      - "%s:%s"\n' \
    "$ENTRY_SERVICE" "$BROWSER_HOST_PORT" "$BROWSER_CONTAINER_PORT" \
    > "$BROWSER_OVERRIDE"
  COMPOSE+=( -f "$BROWSER_OVERRIDE" )
elif [[ "$BROWSER_ACCESS" == "true" ]]; then
  # v1+ publishes the entry service port in its own Compose file already.
  BROWSER_URL="http://localhost:${BROWSER_PORT:-80}"
fi

stop_stats_sampler() {
  if [[ -n "$STATS_PID" ]] && kill -0 "$STATS_PID" 2>/dev/null; then
    : > "$STOP_SAMPLER"
    wait "$STATS_PID" 2>/dev/null || true
  fi
}

restore_baseline_port_mode() {
  if [[ "$BROWSER_ACCESS" == "true" && "$VERSION_LABEL" == "v0" && "$KEEP_BROWSER_ACCESS" != "true" ]]; then
    echo "Restoring baseline Compose mode without a published host port..."
    "${BASE_COMPOSE[@]}" up -d >/dev/null 2>&1 || true
  fi
}
cleanup_run() {
  stop_stats_sampler
  restore_baseline_port_mode
}
trap cleanup_run EXIT

SCALE_ARGS=()
if [[ "$VERSION_LABEL" != "v0" ]]; then
  if [[ -z "${APP_REPLICAS:-}" ]]; then
    APP_REPLICAS="$("${COMPOSE[@]}" ps -q app 2>/dev/null | awk 'NF { count++ } END { print count + 0 }')"
  fi
  if [[ "${APP_REPLICAS:-0}" -gt 0 ]]; then
    SCALE_ARGS+=(--scale "app=$APP_REPLICAS")
  fi
fi

# Git Bash rewrites Unix-looking container paths such as /work/loadtest.js.
# Use Windows-form bind-mount paths, then disable that rewriting for docker run.
DOCKER_SCRIPT_DIR="$SCRIPT_DIR"
DOCKER_OUT_DIR="$OUT_DIR"
if command -v cygpath >/dev/null 2>&1; then
  DOCKER_SCRIPT_DIR="$(cygpath -m "$SCRIPT_DIR")"
  DOCKER_OUT_DIR="$(cygpath -m "$OUT_DIR")"
fi

echo "Starting $VERSION_LABEL services from $COMPOSE_FILE..."
"${COMPOSE[@]}" up -d "${SCALE_ARGS[@]}"

ENTRY_CONTAINER="$("${COMPOSE[@]}" ps -q "$ENTRY_SERVICE")"
if [[ -z "$ENTRY_CONTAINER" ]]; then
  echo "ERROR: Could not find service container: $ENTRY_SERVICE" >&2
  exit 1
fi

NETWORK="$(docker inspect -f '{{range $name, $config := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$ENTRY_CONTAINER" | head -n 1 | tr -d '\r')"
if [[ -z "$NETWORK" ]]; then
  echo "ERROR: Could not resolve the Compose network." >&2
  exit 1
fi

printf 'timestamp,container,cpu_perc,mem_usage\n' > "$STATS_CSV"
STATS_SERVICES=(app postgres)
if [[ "$VERSION_LABEL" != "v0" ]]; then
  STATS_SERVICES+=(nginx)
fi
STATS_CONTAINERS="$(${COMPOSE[@]} ps -q "${STATS_SERVICES[@]}" 2>/dev/null || true)"
if [[ -n "$STATS_CONTAINERS" ]]; then
  (
    while [[ ! -f "$STOP_SAMPLER" ]]; do
      timestamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      # shellcheck disable=SC2086
      docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' $STATS_CONTAINERS 2>/dev/null \
        | while IFS= read -r row; do
            [[ -n "$row" ]] && printf '%s,%s\n' "$timestamp" "$row"
          done >> "$STATS_CSV"
      sleep 2
    done
  ) &
  STATS_PID=$!
fi

echo "Compose network: $NETWORK"
echo "Target: $BASE_URL"
if [[ "$BROWSER_ACCESS" == "true" ]]; then
  echo "Browser access during test: $BROWSER_URL"
fi
echo "Warm-up: 50 VUs for 60 seconds (excluded from measured summary)"

K6_COMMON_ARGS=(
  --rm
  -i
  --network "$NETWORK"
  -e "BASE_URL=$BASE_URL"
  -e "SAFETY_TIMEOUT=$SAFETY_TIMEOUT"
  -e "TEST_MODE=$TEST_MODE"
  -e "VERSION_LABEL=$VERSION_LABEL"
  -e "RUN_LABEL=$RUN_LABEL"
  -v "$DOCKER_SCRIPT_DIR:/work:ro"
)

PROMETHEUS_ARGS=()
if [[ "${K6_PROMETHEUS_RW:-false}" == "true" || -n "${K6_PROMETHEUS_RW_SERVER_URL:-}" ]]; then
  if [[ -z "${K6_PROMETHEUS_RW_SERVER_URL:-}" ]]; then
    echo "ERROR: K6_PROMETHEUS_RW_SERVER_URL is required when K6_PROMETHEUS_RW=true." >&2
    exit 1
  fi
  PROMETHEUS_ARGS+=(--out experimental-prometheus-rw)
  K6_COMMON_ARGS+=(-e "K6_PROMETHEUS_RW_SERVER_URL=$K6_PROMETHEUS_RW_SERVER_URL")
  [[ -n "${K6_PROMETHEUS_RW_TREND_AS_NATIVE_HISTOGRAM:-}" ]] && \
    K6_COMMON_ARGS+=(-e "K6_PROMETHEUS_RW_TREND_AS_NATIVE_HISTOGRAM=$K6_PROMETHEUS_RW_TREND_AS_NATIVE_HISTOGRAM")
fi

echo "Running warm-up..."
set +e
MSYS_NO_PATHCONV=1 docker run "${K6_COMMON_ARGS[@]}" grafana/k6:latest run \
  "${PROMETHEUS_ARGS[@]}" \
  -e TEST_PHASE=warmup /work/loadtest.js \
  > "$OUT_DIR/warmup.log" 2>&1
WARMUP_EXIT=$?
set -e
if [[ "$WARMUP_EXIT" -ne 0 ]]; then
  cat "$OUT_DIR/warmup.log" >&2
  echo "ERROR: warm-up failed with exit code $WARMUP_EXIT." >&2
  exit "$WARMUP_EXIT"
fi

SUMMARY_FILE="summary-${VERSION_LABEL}-${SAFE_RUN_LABEL}-${RUN_ID}.json"
MEASURED_LOG="$OUT_DIR/measured.log"
MEASURED_DOCKER_ARGS=("${K6_COMMON_ARGS[@]}" -v "$DOCKER_OUT_DIR:/out:rw")
echo "Running measured profile: 0 → 10,000 VUs, hold, then ramp down..."
set +e
  MSYS_NO_PATHCONV=1 docker run "${MEASURED_DOCKER_ARGS[@]}" grafana/k6:latest run \
  "${PROMETHEUS_ARGS[@]}" \
  -e TEST_PHASE=measured \
  --summary-trend-stats "avg,min,med,max,p(90),p(95),p(99)" \
  --summary-export "/out/$SUMMARY_FILE" \
  /work/loadtest.js \
  2>&1 | tee "$MEASURED_LOG"
K6_EXIT="${PIPESTATUS[0]}"
set -e

if [[ ! -f "$OUT_DIR/$SUMMARY_FILE" ]]; then
  echo "ERROR: k6 did not produce $SUMMARY_FILE (exit code $K6_EXIT)." >&2
  exit "$K6_EXIT"
fi

summary_field() {
  local metric="$1"
  local field="$2"
  awk -v metric="$metric" -v field="$field" '
    index($0, "\"" metric "\"") && index($0, "{") { in_metric = 1; next }
    in_metric && index($0, "\"" field "\"") {
      line = $0
      sub(/^.*:[[:space:]]*/, "", line)
      gsub(/[,}[:space:]]/, "", line)
      print line
      exit
    }
    in_metric && $0 ~ /^[[:space:]]*\}/ { in_metric = 0 }
  ' "$OUT_DIR/$SUMMARY_FILE"
}

P50="$(summary_field http_req_duration med)"
P95="$(summary_field http_req_duration 'p(95)')"
P99="$(summary_field http_req_duration 'p(99)')"
SUCCESS_P50="$(summary_field 'http_req_duration{expected_response:true}' med)"
SUCCESS_P95="$(summary_field 'http_req_duration{expected_response:true}' 'p(95)')"
SUCCESS_P99="$(summary_field 'http_req_duration{expected_response:true}' 'p(99)')"
RPS="$(summary_field http_reqs rate)"
ERROR_RATE="$(summary_field true_error_rate value)"

cat <<SUMMARY

Load test complete
version: $VERSION_LABEL
run_label: $RUN_LABEL
summary: $OUT_DIR/$SUMMARY_FILE
p50_latency_ms: ${P50:-unavailable}
p95_latency_ms: ${P95:-unavailable}
p99_latency_ms: ${P99:-unavailable}
successful_response_p50_latency_ms: ${SUCCESS_P50:-unavailable}
successful_response_p95_latency_ms: ${SUCCESS_P95:-unavailable}
successful_response_p99_latency_ms: ${SUCCESS_P99:-unavailable}
rps: ${RPS:-unavailable}
true_error_rate: ${ERROR_RATE:-unavailable}
Measurement mode: latency (no request timeout); timeouts are not used.
docker_stats_csv: $STATS_CSV
artifacts: $OUT_DIR
SUMMARY

if [[ "$K6_EXIT" -ne 0 ]]; then
  echo "WARNING: k6 exited with code $K6_EXIT; summary was still written." >&2
fi

exit 0
