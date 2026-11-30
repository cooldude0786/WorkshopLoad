# v0 monitoring

This stack monitors v0 only. It runs independently from the v0 Compose project and can be extended to v1-v3 later.

## Start

```bash
docker compose -p workshop-monitoring -f monitoring/docker-compose.yml up -d
```

Grafana is at [http://localhost:3001](http://localhost:3001). Log in with `admin` / `admin`, then open the **v0 Workshop** dashboard. The dashboard is provisioned from JSON and should appear in the **Workshop** folder.

## Send k6 metrics

Run the load test with Prometheus remote-write enabled:

```bash
K6_PROMETHEUS_RW_SERVER_URL=http://host.docker.internal:9090/api/v1/write ./loadtest/run_loadtest.sh v0 my-run
```

The same variable can be set in the environment before running `loadtest/run_loadtest.sh`. Because k6 runs in Docker, use `host.docker.internal` to reach Prometheus on the host. The script passes it to both warm-up and measured k6 phases and enables the existing experimental Prometheus remote-write output; it does not change the load profile, thresholds, or output behavior. `K6_PROMETHEUS_RW=true` remains supported and still requires the server URL.

## Verify

1. Start v0, for example: `docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml up -d`.
2. Start this monitoring stack and run a short k6 test with `K6_PROMETHEUS_RW_SERVER_URL` set.
3. Open Grafana and confirm that container CPU/memory and k6 latency, request-rate, and error-rate panels update.

For v0, app and Postgres cAdvisor series are expected. The nginx series appears only if an nginx container is present. Cache and queue panels are intentionally absent because v0 has neither. The `v0 baseline` panel records the known baseline: p95 ~4.8s (10k), CPU pinned at the 0.5 limit, Postgres <9%, and 73% timeout.
