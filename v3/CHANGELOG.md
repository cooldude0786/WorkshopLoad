# v3 changelog

## Added vs v2

- Added RabbitMQ (`rabbitmq:3-alpine`) as a durable message queue for redirect click events.
- Changed redirect analytics from synchronous HTTP delivery to fire-and-forget queue publishing when `QUEUE_URL` is present.
- Added a separate `analytics-consumer` process that consumes `redirect-events` messages and writes `redirect_events` rows to PostgreSQL.
- Kept the V2 Redis redirect cache, PgBouncer pool, PostgreSQL, and Nginx wiring.

V0, V1, and V2 remain unchanged and runnable. V3 adds only the queue and consumer path behind the `QUEUE_URL` environment toggle; the old V2 synchronous `/event` endpoint is not exposed by the V3 consumer.
