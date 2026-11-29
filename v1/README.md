# v1 — Nginx and horizontal app scaling

v1 adds Nginx as the only host-published service and allows multiple replicas of the unchanged app behind it. Nginx is configured with an elevated worker-connection and file-descriptor budget so the load balancer itself does not fail at the fixed 10k-VU profile.

Passive upstream health checks are deliberately disabled with `max_fails=0`. Under heavy load, a slow database can make healthy app replicas respond slowly; treating those slow responses as dead caused a `no live upstreams` 502 storm. With this setting, the system surfaces the real behavior as slow responses and possible 504s instead of immediately making the whole system look dead.

## Start v1

Stop v0 first:

```bash
docker compose -p workshop-v0 --env-file .env -f v0/docker-compose.yml down
```

Start one app replica:

```bash
docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml up -d --scale app=1
```

Scale to three replicas:

```bash
docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml up -d --scale app=3
```

Scale to five replicas:

```bash
docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml up -d --scale app=5
```

Stop v1:

```bash
docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml down
```

v0 and v1 are separate Compose projects (`workshop-v0` and `workshop-v1`). Bring one down before bringing up the other so the workshop stages stay isolated.

## Verify routing

Nginx is available at `http://localhost:80` and is the only service with a host port. Check health:

```bash
curl -s http://localhost/health
```

Repeated health requests should show different app container hostnames after scaling:

```bash
for i in $(seq 1 20); do curl -s http://localhost/health; echo; done
```

Nginx access logs include the selected upstream address:

```bash
docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml logs -f nginx
```

Look for fields such as `upstream_addr=172.x.x.x:3000`.

To watch CPU spread across five replicas during a short test, get the current app container IDs and stream their stats:

```bash
APP_CONTAINERS=$(docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml ps -q app)
docker stats $APP_CONTAINERS
```

Each replica has the same `0.5` CPU limit. The load should distribute work across the app containers rather than pinning only one container.

## Run the same load test

From the repository root:

```bash
cd loadtest && APP_REPLICAS=3 BASE_URL=http://nginx:80 ./run_loadtest.sh v1 baseline-v1
```

The runner resolves `../v1/docker-compose.yml` and `../.env` from its `loadtest/` location, uses project `workshop-v1`, preserves the current app replica count when `APP_REPLICAS` is omitted, and runs the unchanged `loadtest.js` inside the v1 Compose network. Results are written under `../artifacts/loadtest/v1/<timestamp>/`.

Compare these latency-measured numbers against the v0 10k-VU result:

- All-request p50, p95, and p99 latency.
- RPS.
- True server-error rate; safety-net timeouts are not treated as the measurement signal.

## What to expect

With three or five app replicas, app CPU pressure should be distributed across containers. Latency should improve and RPS should rise compared with v0. Under severe load, expect a mix of slow successful responses and possible 504s rather than a flood of instant 502 `no live upstreams` responses. PostgreSQL may become the next bottleneck as more app replicas create more concurrent database work; that is the signal for the later v2 setup.
