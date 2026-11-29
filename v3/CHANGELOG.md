# v3 changelog

## Added vs v2

- Increased each app replica from `0.5` CPU to `1.0` CPU.
- Increased each analytics worker from `0.5` CPU to `1.0` CPU.
- Enabled the existing analytics service to scale with `--scale analytics=N`.
- Kept the v2 Redis cache, async write path, PgBouncer pool, PostgreSQL, and tuned Nginx wiring unchanged.

The endpoints, app image, 256MB memory limit, and `init/init.sql` schema remain unchanged. v3 changes hardware capacity and replica counts only.
