# v3 — scale the hardware

v3 is based on v2. It keeps caching, asynchronous writes, Redis, PgBouncer, PostgreSQL, and Nginx, but doubles the CPU available to each app and analytics replica. The purpose is to prove that the remaining v2 bottleneck was app CPU capacity.

## Stop the previous version

Only one version should own host port 80:

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml down
```

## Scenario A: 3 app replicas and 2 analytics workers

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml up -d --scale app=3 --scale analytics=2
```

Run the unchanged 10k load test:

```bash
cd loadtest
BASE_URL=http://nginx:80 APP_REPLICAS=3 ./run_loadtest.sh v3 baseline-v3-3app-2analytics
```

Record p50, p95, p99, RPS, true error rate, and app/PostgreSQL CPU from the artifact directory.

## Scenario B: 5 app replicas and 4 analytics workers

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml up -d --scale app=5 --scale analytics=4
```

Run the same unchanged test again:

```bash
BASE_URL=http://nginx:80 APP_REPLICAS=5 ./run_loadtest.sh v3 baseline-v3-5app-4analytics
```

Artifacts are written under `../artifacts/loadtest/v3/<timestamp>/`.

## What to observe

Monitor all containers while each run is active:

```bash
docker stats $(docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml ps -q nginx app analytics pgbouncer redis postgres)
```

Each app and analytics replica has a `1.0` CPU limit. Compare the two runs on:

- all-request p50, p95, and p99 latency;
- RPS and true server-error rate;
- CPU distribution across app replicas;
- PostgreSQL CPU and PgBouncer behavior.

Expected direction: the 5-app/4-worker scenario should deliver higher throughput and lower latency than the 3-app/2-worker scenario. If PostgreSQL remains moderate while app CPU falls away from its limit, the experiment proves the hardware bottleneck diagnosis.

## Results

| Metric | 3 app / 2 analytics | 5 app / 4 analytics |
|---|---:|---:|
| p50 latency | pending | pending |
| p95 latency | pending | pending |
| p99 latency | pending | pending |
| RPS | pending | pending |
| true error rate | pending | pending |
| bottleneck | pending | pending |

Final lesson: **v2 optimized the software; v3 scaled the hardware.**

## Stop v3

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml down
```
