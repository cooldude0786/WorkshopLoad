# v2 changelog

## Added vs v1

- Added Redis cache-aside reads: repeated `GET /read` requests are served from Redis, reducing PostgreSQL read queries.
- Added the analytics worker path: `POST /write` sends an internal event and returns `201` immediately; analytics performs the PostgreSQL insert asynchronously.
- Added PgBouncer in transaction-pooling mode with `default_pool_size=25`, limiting active database connections from the app and analytics services.
- Added separate v2 Nginx wiring with the v1 tuned worker limits and `max_fails=0` behavior.

The endpoints, endpoint response shapes, 0.5 CPU limit, 256MB app memory limit, and `init/init.sql` schema are unchanged. Only v2 wiring and the optional cache/async-write path were added.
