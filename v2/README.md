# v2 — cache, connection pooling, and async writes

v2 keeps the v1 load balancer and app replicas, then reduces database pressure in three ways: Redis serves repeated reads, the analytics service moves writes off the user request path, and PgBouncer caps active database connections.

## Start

Stop v1 first:

```bash
docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml down
```

Start v2 with three app replicas:

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml up -d --scale app=3
```

Verify the public endpoint:

```bash
curl -s http://localhost/health
curl -s http://localhost/read
```

## Verify the new paths

Repeated reads should show `cache_miss` once and `cache_hit` afterward in app logs:

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml logs -f app
```

Send a write and then read it:

```bash
curl -s -X POST http://localhost/write -H 'Content-Type: application/json' -d '{"value":"v2-demo"}'
curl -s http://localhost/read
```

The write returns immediately with the same fields (`id`, `value`, `created_at`); the analytics worker performs the database insert in the background.

Inspect the PgBouncer service and database connections:

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml logs pgbouncer
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml exec postgres psql -U "$DB_USER" -d "$DB_NAME" -c "SELECT count(*) AS connections FROM pg_stat_activity;"
```

The pool is configured with transaction pooling and `DEFAULT_POOL_SIZE=25`, so app-side concurrency does not become an equal number of active PostgreSQL connections.

## Run the constant load test

From `loadtest/`:

```bash
BASE_URL=http://nginx:80 APP_REPLICAS=3 ./run_loadtest.sh v2 baseline-v2
```

## Stop

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml down
```

## Expected 10k result

Compared with v1, successful p95 latency should drop significantly, RPS should rise, and Nginx should not produce a `no live upstreams` 502 storm. PostgreSQL CPU and active connections should be lower or more controlled because reads are cached, writes are handled asynchronously, and PgBouncer limits database concurrency. These are predictions until the 10k run is completed.
