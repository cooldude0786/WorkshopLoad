# v1 changelog

## Added vs v0

- Added an Nginx 1.27-alpine load balancer in front of the app.
- Published host port 80 only on the Nginx service.
- Added Docker-DNS-based upstream routing to `app:3000`.
- Enabled horizontal app scaling with `docker compose ... --scale app=N`.
- Added upstream-aware access logging so the serving replica can be observed.
- Raised Nginx worker connection and file-descriptor limits so the load balancer can accept the fixed 10k-VU profile.

## Health-check behavior

- nginx: set `max_fails=0` on the upstream to stop health-check-induced 502 storms; slow replicas now surface as latency, not `no live upstreams`.

The app, app/Dockerfile, init/init.sql, the 0.5 CPU limit, the endpoints, and the DB schema are unchanged from v0. Only wiring (Nginx + scaling) was added.
