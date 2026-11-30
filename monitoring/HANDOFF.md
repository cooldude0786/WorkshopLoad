# Monitoring handoff

## Current scope

This work adds monitoring for **v0 only**. Do not add monitoring to v1-v3 yet. The v0 Compose file, nginx, app, init, and v1+ files were intentionally left unchanged. The only load-test change is the optional k6 Prometheus remote-write hook in `loadtest/run_loadtest.sh`.

## What is included

- `monitoring/docker-compose.yml`: Prometheus, Grafana, and cAdvisor on `monitoring-net`.
- `monitoring/prometheus.yml`: cAdvisor and Prometheus scrape jobs plus the Prometheus remote-write receiver flag.
- Grafana provisioning and the JSON dashboard `v0 Workshop`.
- `loadtest/run_loadtest.sh`: when `K6_PROMETHEUS_RW_SERVER_URL` is set, remote-write is enabled for both warm-up and measured k6 phases.

## Start on another machine

From the repository root, with Docker Desktop running:

```bash
docker compose -p workshop-monitoring -f monitoring/docker-compose.yml up -d
docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml up -d
```

Grafana is available at `http://localhost:3001` with `admin/admin`. Prometheus is at `http://localhost:9090`.

Run k6 from Git Bash. Because k6 runs inside Docker, use `host.docker.internal` rather than `localhost` for Prometheus:

```bash
export K6_PROMETHEUS_RW_SERVER_URL=http://host.docker.internal:9090/api/v1/write
./loadtest/run_loadtest.sh v0 monitoring-test
```

## Verification

Open `http://localhost:9090/targets`; both `cadvisor` and `prometheus` should be **UP**. In Prometheus, these should return data during a test:

```promql
container_cpu_usage_seconds_total
k6_http_reqs_total
k6_http_req_failed_rate
```

Then open the `Workshop / v0 Workshop` dashboard and use a `Last 1 hour` time range if needed. The dashboard should show v0 app/Postgres CPU and memory, k6 latency p50/p95/p99, request rate, error rate, and the `v0 baseline` text panel. Cache and queue panels are intentionally absent.

## Troubleshooting

- If k6 reports `connection refused` for `localhost:9090`, use `host.docker.internal:9090` in `K6_PROMETHEUS_RW_SERVER_URL`.
- If Grafana shows no data, first query the metrics directly in Prometheus. This distinguishes missing remote-write data from a dashboard query issue.
- If the dashboard JSON changes, recreate Grafana: `docker compose -p workshop-monitoring -f monitoring/docker-compose.yml up -d --force-recreate grafana`.
