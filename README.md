# Scalable Architecture Workshop

This repository is a version-by-version scalability demo for a workshop. v0 is the deliberately small baseline: one stateless Node.js app and one PostgreSQL database. Later versions will change architecture wiring while keeping the app source, schema, and constant load test shared.

The repository rules are:

- Keep one shared app source in `app/`.
- Keep one shared schema and seed script in `init/`.
- Keep the constant load and verification scripts in `loadtest/`.
- Per-version folders contain Compose wiring only.
- Do not change v0 behavior or its recorded baseline numbers during refactors.

## Run v0

From the repository root:

```bash
docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml up -d
```

Check the services:

```bash
docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml ps
```

The v0 app has no host port mapping. Test it from the Compose network or use a temporary browser override for manual inspection. The app endpoints are `GET /health`, `GET /read`, and `POST /write`.

Stop v0 while preserving the named PostgreSQL volume:

```bash
docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml down
```

Every version is a separate Compose project. Bring one version down before bringing up another, for example `workshop-v0` before `workshop-v1`.

## Verify the v0 failure baseline

From the repository root:

```bash
cd loadtest && ./verify_v0_load.sh
```

The script starts v0, runs the 100-VU verification workload, samples app/PostgreSQL resources, parses structured app logs, and writes results under `../artifacts/v0-load/`. It must still report `v0 FAILS CONVINCINGLY` with p95 in roughly the 400–500 ms range at 100 VUs, app CPU plateauing at the 0.5 limit, and PostgreSQL below 9% CPU.

The detailed verification instructions remain in [README_v0_load.md](README_v0_load.md).

## Run the constant cross-version load test

From `loadtest/`:

```bash
cd loadtest && ./run_loadtest.sh v0 baseline-v0
```

The runner resolves `../v0/docker-compose.yml` and `../.env`, uses the explicit `workshop-v0` Compose project, and runs k6 on the Compose network. The constant test warms up for 60 seconds at 50 VUs, then ramps 0 → 10,000 VUs over 3 minutes, holds for 2 minutes, and ramps down over 1 minute. It keeps the load profile and 80/20 read/write traffic unchanged across versions.

New results are written under `../artifacts/loadtest/v0/<timestamp>/`. The same runner will use `../v1/docker-compose.yml` and project `workshop-v1` when v1 exists.

The v0 baseline numbers and manual-vs-loaded demo are recorded in [baseline.md](baseline.md). This refactor must not change the v0 endpoints, CPU limit, database schema, load profile, verdict logic, or observed baseline numbers.

## Latency-measured comparison

The constant test uses a single safety-net timeout of `SAFETY_TIMEOUT=300s` by default. This test measures latency, not timeouts. Every request completes; we compare how slow each version is. Error rate = true server errors only.

The safety-net value is not a normal request cutoff. The fixed ramp/hold/ramp-down profile and deterministic 80/20 read/write mix are unchanged. The summary reports all-request p50/p95/p99 latency, RPS, and `true_error_rate`; the line `Measurement mode: latency (no request timeout); timeouts are not used.` is included in each measured summary.

v0 and v1 must be re-run with this measurement version of the script so all versions are comparable. From the repository root, run them in order:

```bash
docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml up -d
cd loadtest && BASE_URL=http://app:3000 ./run_loadtest.sh v0 baseline-v0-latency
cd ..
docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml down
docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml up -d --scale app=3
cd loadtest && BASE_URL=http://nginx:80 APP_REPLICAS=3 ./run_loadtest.sh v1 baseline-v1-latency
```

The new summaries are written under `artifacts/loadtest/<version>/<timestamp>/`.
