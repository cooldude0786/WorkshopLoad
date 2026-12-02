# v2 — Redis redirect cache and Analytics service

V2 keeps the V1 load balancer and app replicas, then adds Redis cache-aside lookups for `GET /r/:code`, a separate Analytics service that records redirect clicks in PostgreSQL, direct synchronous HTTP communication at `POST /event`, and PgBouncer transaction pooling. There is no message queue in V2. V0 and V1 remain unchanged and runnable.

## Start V2

```bash
docker compose -p workshop-v1 --env-file .env -f v1/docker-compose.yml down
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml up -d --scale app=3
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml ps
```

## Verify redirect caching

Create a valid short link:

```bash
curl -s -X POST http://localhost/write \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/v2-cache-demo"}'
```

Copy the returned `short_code`, then request it twice:

```bash
curl -I http://localhost/r/SHORT_CODE
curl -I http://localhost/r/SHORT_CODE
```

Check the cache logs:

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml logs app | grep -E 'cache_(miss|hit)'
```

The first request should log `cache_miss`; the second should log `cache_hit`.

## Verify Analytics

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml logs analytics | grep redirect_recorded
```

The Analytics service writes redirect clicks to `redirect_events`:

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml exec postgres \
  psql -U "$DB_USER" -d "$DB_NAME" \
  -c "SELECT short_code, clicked_at FROM redirect_events ORDER BY id DESC LIMIT 10;"
```

Do not run the full load test yet; first verify redirect, cache-hit, and analytics behavior.

## Stop V2

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml down
```
