# v3 — asynchronous redirect analytics with RabbitMQ

V3 keeps the V2 Redis redirect cache and replaces the synchronous redirect-to-Analytics HTTP call with a durable RabbitMQ message queue. The redirect service publishes a click event without waiting for the consumer, then returns the redirect. The separate `analytics-consumer` service reads `redirect-events` messages and writes clicks to PostgreSQL.

V0, V1, and V2 remain unchanged and runnable. V3 does not run a full load test yet; verify the asynchronous flow first.

## Start V3

Stop the previous version because V3 owns host port 80:

```bash
docker compose -p workshop-v2 --env-file .env -f v2/docker-compose.yml down
```

Start V3 with three redirect-service replicas:

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml up -d --scale app=3
```

Check all services:

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml ps
```

## Verify queue publishing and consumption

Create a valid short link:

```bash
curl -s -X POST http://localhost/write \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/v3-queue-demo"}'
```

Copy the returned `short_code`, then redirect it:

```bash
curl -s -o /dev/null -w 'HTTP %{http_code}\n' \
  "http://localhost/r/SHORT_CODE"
```

The redirect-service app logs should show the event being published without waiting for Analytics:

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml logs --no-color app | grep queue_event_published
```

The consumer logs should show the event being processed:

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml logs --no-color analytics-consumer | grep queue_event_consumed
```

Verify the click was written to PostgreSQL:

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml exec postgres \
  psql -U "$DB_USER" -d "$DB_NAME" \
  -c "SELECT short_code, clicked_at FROM redirect_events ORDER BY id DESC LIMIT 10;"
```

## Check queue backlog

RabbitMQ management is not exposed to the host in V3. Inspect the queue from inside the broker container:

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml exec message-queue \
  rabbitmqctl list_queues name messages_ready messages_unacknowledged consumers
```

The `redirect-events` row shows messages waiting, unacknowledged messages, and active consumers.

## Monitor services

```bash
docker stats $(docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml ps -q)
```

## Stop V3

```bash
docker compose -p workshop-v3 --env-file .env -f v3/docker-compose.yml down
```
