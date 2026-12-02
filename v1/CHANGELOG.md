# v1 changelog

## Added vs v0

- The application code, `app/Dockerfile`, `init/init.sql`, endpoint contracts, and database schema are unchanged and remain frozen.
- Added Nginx as the only host-published service, listening on port 80.
- Added Docker-DNS-based routing to the unchanged app at `app:3000`.
- Enabled horizontal scaling with `docker compose ... --scale app=N`.
- Added upstream-aware access logging so the serving replica can be observed.

V1 adds only the Nginx load balancer and replica scaling. Redis, queues, and workers are intentionally deferred to later versions.
