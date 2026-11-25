#!/usr/bin/env bash
set -euo pipefail

# Run from any directory; all Compose paths are resolved relative to this file.
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

COMPOSE=(docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml)
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="$ROOT_DIR/artifacts/v0-load/run-$RUN_ID"
STATS_CSV="$OUT_DIR/docker-stats.csv"
SUMMARY_FILE="$OUT_DIR/summary.txt"
K6_LOG="$OUT_DIR/k6.log"
METRICS_FILE="$OUT_DIR/request-metrics.tsv"

mkdir -p "$OUT_DIR"

APP_CONTAINER=""
POSTGRES_CONTAINER=""
STATS_PID=""
K6_PID=""

cleanup_background_processes() {
  if [[ -n "$STATS_PID" ]] && kill -0 "$STATS_PID" 2>/dev/null; then
    kill "$STATS_PID" 2>/dev/null || true
    wait "$STATS_PID" 2>/dev/null || true
  fi
  if [[ -n "$K6_PID" ]] && kill -0 "$K6_PID" 2>/dev/null; then
    kill "$K6_PID" 2>/dev/null || true
    wait "$K6_PID" 2>/dev/null || true
  fi
}

trap cleanup_background_processes EXIT INT TERM

echo "Starting v0 services..."
"${COMPOSE[@]}" up -d

APP_CONTAINER="$("${COMPOSE[@]}" ps -q app)"
POSTGRES_CONTAINER="$("${COMPOSE[@]}" ps -q postgres)"

if [[ -z "$APP_CONTAINER" || -z "$POSTGRES_CONTAINER" ]]; then
  echo "ERROR: Could not find app and postgres containers." >&2
  exit 1
fi

APP_NAME="$(docker inspect -f '{{.Name}}' "$APP_CONTAINER" | sed 's#^/##')"
POSTGRES_NAME="$(docker inspect -f '{{.Name}}' "$POSTGRES_CONTAINER" | sed 's#^/##')"
NETWORK="$(docker inspect -f '{{range $name, $config := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$APP_CONTAINER" | head -n 1 | tr -d '\r')"

if [[ -z "$NETWORK" ]]; then
  echo "ERROR: Could not determine the Compose network." >&2
  exit 1
fi

echo "Waiting for PostgreSQL healthcheck..."
postgres_ready=0
for _ in $(seq 1 60); do
  health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}unknown{{end}}' "$POSTGRES_CONTAINER" 2>/dev/null || true)"
  if [[ "$health" == "healthy" ]]; then
    postgres_ready=1
    break
  fi
  sleep 2
done

if [[ "$postgres_ready" -ne 1 ]]; then
  echo "ERROR: PostgreSQL did not become healthy." >&2
  exit 1
fi

echo "Waiting for app /health..."
app_ready=0
for _ in $(seq 1 60); do
  if docker run --rm --network "$NETWORK" curlimages/curl:8.10.1 \
      -fsS --max-time 5 http://app:3000/health >/dev/null 2>&1; then
    app_ready=1
    break
  fi
  sleep 2
done

if [[ "$app_ready" -ne 1 ]]; then
  echo "ERROR: App /health did not return HTTP 200." >&2
  exit 1
fi

printf 'timestamp,container,CPUPerc,MemUsage\n' > "$STATS_CSV"

RUN_START="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Running k6: 100 VUs for 60 seconds..."

docker run --rm -i --network "$NETWORK" grafana/k6:latest run - > "$K6_LOG" 2>&1 <<'K6_SCRIPT' &
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  vus: 100,
  duration: '60s',
};

export default function () {
  if (Math.random() < 0.8) {
    const response = http.get('http://app:3000/read');
    check(response, { 'GET /read is 2xx': (r) => r.status >= 200 && r.status < 300 });
    return;
  }

  const response = http.post(
    'http://app:3000/write',
    JSON.stringify({ value: `load-${__VU}-${__ITER}` }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  check(response, { 'POST /write is 2xx': (r) => r.status >= 200 && r.status < 300 });
}
K6_SCRIPT
K6_PID=$!

(
  while kill -0 "$K6_PID" 2>/dev/null; do
    timestamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    docker stats --no-stream \
      --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' \
      "$APP_CONTAINER" "$POSTGRES_CONTAINER" 2>/dev/null \
      | while IFS= read -r row; do
          [[ -n "$row" ]] && printf '%s,%s\n' "$timestamp" "$row"
        done >> "$STATS_CSV"
    sleep 2
  done
) &
STATS_PID=$!

set +e
wait "$K6_PID"
K6_EXIT=$?
set -e
wait "$STATS_PID" 2>/dev/null || true
STATS_PID=""

echo "k6 finished with exit code $K6_EXIT."

# Compose prefixes each log line. Extract status and latency from the JSON payload
# without requiring jq, Python, Node, or any host-side package installation.
"${COMPOSE[@]}" logs --no-color --since "$RUN_START" app \
  | sed -E 's/^[^|]*\|[[:space:]]*//' \
  | sed -nE 's/.*"status":([0-9]+).*"latency_ms":([0-9]+(\.[0-9]+)?).*/\1 \2/p' \
  > "$METRICS_FILE"

REQUEST_COUNT="$(wc -l < "$METRICS_FILE" | tr -d ' ')"
ERROR_COUNT="$(awk '$1 !~ /^2/ { count++ } END { print count + 0 }' "$METRICS_FILE")"

if [[ "$REQUEST_COUNT" -gt 0 ]]; then
  ERROR_RATE="$(awk -v errors="$ERROR_COUNT" -v total="$REQUEST_COUNT" 'BEGIN { printf "%.2f", (errors / total) * 100 }')"
  sort -k2,2n "$METRICS_FILE" | awk '{ print $2 }' > "$OUT_DIR/latencies.sorted"
else
  ERROR_RATE="100.00"
  : > "$OUT_DIR/latencies.sorted"
fi

quantile() {
  local percentile="$1"
  if [[ "$REQUEST_COUNT" -eq 0 ]]; then
    printf '0.00'
    return
  fi
  awk -v p="$percentile" -v n="$REQUEST_COUNT" '
    { values[NR] = $1 }
    END {
      rank = int((p * n) + 0.999999)
      if (rank < 1) rank = 1
      if (rank > n) rank = n
      printf "%.2f", values[rank]
    }
  ' "$OUT_DIR/latencies.sorted"
}

P50="$(quantile 0.50)"
P95="$(quantile 0.95)"
P99="$(quantile 0.99)"

APP_CPU_PEAK="$(awk -F, -v name="$APP_NAME" '
  NR > 1 && $2 == name {
    gsub(/%/, "", $3)
    if ($3 > peak) peak = $3
  }
  END { printf "%.2f", peak + 0 }
' "$STATS_CSV")"

POSTGRES_CPU_PEAK="$(awk -F, -v name="$POSTGRES_NAME" '
  NR > 1 && $2 == name {
    gsub(/%/, "", $3)
    if ($3 > peak) peak = $3
  }
  END { printf "%.2f", peak + 0 }
' "$STATS_CSV")"

APP_CPU_NEAR_LIMIT_SAMPLES="$(awk -F, -v name="$APP_NAME" '
  NR > 1 && $2 == name {
    gsub(/%/, "", $3)
    if ($3 >= 45) count++
  }
  END { print count + 0 }
' "$STATS_CSV")"

APP_CPU_PLATEAU="NO"
if awk -v peak="$APP_CPU_PEAK" -v samples="$APP_CPU_NEAR_LIMIT_SAMPLES" \
    'BEGIN { exit !(peak >= 45 && samples >= 5) }'; then
  APP_CPU_PLATEAU="YES"
fi

VERDICT="v0 DID NOT BREAK — tune cpus limit or increase per-request work"
if [[ "$APP_CPU_PLATEAU" == "YES" ]] && awk -v p95="$P95" 'BEGIN { exit !(p95 >= 60) }'; then
  VERDICT="v0 FAILS CONVINCINGLY"
fi

{
  echo "v0 load verification"
  echo "run_id: $RUN_ID"
  echo "load: 100 VUs, 60 seconds, approximately 80% GET /read and 20% POST /write"
  echo "request_count: $REQUEST_COUNT"
  echo "error_count: $ERROR_COUNT"
  echo "error_rate_percent: $ERROR_RATE"
  echo "app_cpu_peak_percent: $APP_CPU_PEAK"
  echo "app_cpu_near_limit_samples: $APP_CPU_NEAR_LIMIT_SAMPLES"
  echo "app_cpu_plateaued_at_0.5_core_limit: $APP_CPU_PLATEAU"
  echo "postgres_cpu_peak_percent: $POSTGRES_CPU_PEAK"
  echo "p50_latency_ms: $P50"
  echo "p95_latency_ms: $P95"
  echo "p99_latency_ms: $P99"
  echo "manual_baseline_ms: 6"
  echo "p95_failure_threshold_ms: 60"
  echo "verdict: $VERDICT"
  echo "docker_stats_csv: $STATS_CSV"
  echo "k6_log: $K6_LOG"
} | tee "$SUMMARY_FILE"

echo
echo "Artifacts written to: $OUT_DIR"
echo "v0 services were left running."

# A non-zero k6 exit is useful to callers, but the summary verdict is the
# architecture result. Keep the script repeatable even when k6 reports errors.
exit 0
