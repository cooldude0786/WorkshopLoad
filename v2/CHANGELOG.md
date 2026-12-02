# v2 changelog

## Added vs v1

- Added Redis cache-aside behavior for `GET /r/:code`, with a 60-second TTL.
- Added `cache_hit` and `cache_miss` logs for redirect lookups.
- Split redirect traffic from click analytics: the app resolves and redirects, then sends a direct synchronous HTTP event to the Analytics service at `POST /event`.
- Added an Analytics service using the same app image to persist redirect clicks in PostgreSQL.
- Added Redis and PgBouncer transaction pooling with `DEFAULT_POOL_SIZE=25`.
- Kept the existing write-event path for compatibility with the current service wiring.

V0 and V1 remain unchanged and runnable. V2 adds only the Redis cache, Analytics service, PgBouncer, and their Compose wiring; it does not introduce a message queue.
