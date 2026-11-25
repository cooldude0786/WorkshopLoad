# v0 Load Verification

`loadtest/verify_v0_load.sh` stress-tests the unchanged v0 baseline. It starts the Compose stack, waits for PostgreSQL and `/health`, runs k6 inside the Compose network, samples Docker resource usage, parses structured app logs, prints a summary, and leaves v0 running.

## Run

From the repository root:

```bash
cd loadtest
chmod +x verify_v0_load.sh
./verify_v0_load.sh
```

The script uses the explicit Compose project `workshop-v0`, root `.env`, and `../v0/docker-compose.yml`. It runs 100 VUs for 60 seconds with approximately 80% `GET /read` and 20% `POST /write` traffic. The app port is not published.

## Convincing failure

The verdict is `v0 FAILS CONVINCINGLY` when app CPU stays near the Compose `0.5`-core limit and p95 latency reaches at least 60 ms, which is 10x the approximately 6 ms manual baseline. The summary also reports PostgreSQL's CPU peak. If the workload does not meet both thresholds, it prints:

```text
v0 DID NOT BREAK — tune cpus limit or increase per-request work
```

No artificial delay is added to the app.

## Artifacts

Results are written under:

```text
../artifacts/v0-load/run-<UTC timestamp>/
```

Each run contains the Docker stats CSV, k6 log, request metrics, sorted latencies, and summary. Run twice to compare repeatability:

```bash
./verify_v0_load.sh
./verify_v0_load.sh
```

Stop v0 from the repository root with:

```bash
docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml down
```
