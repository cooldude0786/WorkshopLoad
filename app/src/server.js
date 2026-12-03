const express = require('express');
const os = require('os');
const http = require('http');
const { randomBytes } = require('crypto');
const amqp = require('amqplib');
const { Pool } = require('pg');
const { createClient } = require('redis');

const app = express();
const port = Number(process.env.PORT || 3000);
const hostname = os.hostname();
const role = process.env.ROLE || '';
const isAnalyticsWorker = role === 'analytics';
const isAnalyticsConsumer = role === 'analytics-consumer';
const isBackgroundService = isAnalyticsWorker || isAnalyticsConsumer;
const redisUrl = process.env.REDIS_URL || '';
const analyticsUrl = process.env.ANALYTICS_URL || '';
const queueUrl = process.env.QUEUE_URL || '';
const cacheTtlSeconds = Number(process.env.CACHE_TTL_SECONDS || 60);
const queueName = process.env.QUEUE_NAME || 'redirect-events';

const requiredDbEnv = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];
for (const name of requiredDbEnv) {
  if (!process.env[name]) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
}

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  max: 10,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000
});

let redis;
if (redisUrl && !isBackgroundService) {
  redis = createClient({ url: redisUrl });
  redis.on('error', (error) => console.error(JSON.stringify({ event: 'redis_error', error: error.message, hostname })));
}

app.use(express.json({ limit: '16kb' }));

// Allow the local Vite frontend to call the API from the browser. Set
// FRONTEND_ORIGIN to a comma-separated list when using another frontend URL.
const allowedOrigins = (process.env.FRONTEND_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use((req, res, next) => {
  const requestOrigin = req.headers.origin;
  if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'Location');
  }

  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});

const cacheKey = 'demo_records:latest';
const redirectCacheKey = (shortCode) => `redirect:${shortCode}`;
const shortCodeAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

const generateShortCode = () => {
  const bytes = randomBytes(6);
  return Array.from(bytes, (byte) => shortCodeAlphabet[byte % shortCodeAlphabet.length]).join('');
};

const ensureShortenerSchema = async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(73120419)');
    await client.query('ALTER TABLE demo_records ADD COLUMN IF NOT EXISTS short_code TEXT');
    await client.query('ALTER TABLE demo_records ADD COLUMN IF NOT EXISTS long_url TEXT');
    await client.query('UPDATE demo_records SET long_url = value WHERE long_url IS NULL');
    await client.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS demo_records_short_code_idx ON demo_records (short_code) WHERE short_code IS NOT NULL'
    );
    await client.query(`
      CREATE TABLE IF NOT EXISTS redirect_events (
        id BIGSERIAL PRIMARY KEY,
        short_code TEXT NOT NULL,
        clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(
      'CREATE INDEX IF NOT EXISTS redirect_events_short_code_idx ON redirect_events (short_code, clicked_at DESC)'
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
};

const sendWriteEvent = (value, shortCode) => new Promise((resolve) => {
  if (!analyticsUrl) return resolve();
  const target = new URL('/events/write', analyticsUrl);
  const body = JSON.stringify({ value, short_code: shortCode });
  const request = http.request({
    hostname: target.hostname,
    port: target.port || 80,
    path: target.pathname,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    timeout: 1000
  }, (response) => {
    response.resume();
    response.on('end', resolve);
  });
  request.on('error', resolve);
  request.on('timeout', () => request.destroy());
  request.write(body);
  request.end();
});

const sendRedirectEvent = (shortCode) => new Promise((resolve) => {
  if (!analyticsUrl) return resolve();
  const target = new URL('/event', analyticsUrl);
  const body = JSON.stringify({ short_code: shortCode });
  const request = http.request({
    hostname: target.hostname,
    port: target.port || 80,
    path: target.pathname,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    timeout: 1000
  }, (response) => {
    response.resume();
    response.on('end', resolve);
  });
  request.on('error', resolve);
  request.on('timeout', () => request.destroy());
  request.write(body);
  request.end();
});

let queueConnection;
let queueChannel;

const getQueueChannel = async () => {
  if (!queueUrl) return null;
  if (!queueChannel) {
    queueConnection = await amqp.connect(queueUrl);
    queueConnection.on('error', (error) => {
      console.error(JSON.stringify({ event: 'queue_connection_error', error: error.message, hostname }));
    });
    queueChannel = await queueConnection.createChannel();
    await queueChannel.assertQueue(queueName, { durable: true });
  }
  return queueChannel;
};

const publishRedirectEvent = async (shortCode) => {
  try {
    const channel = await getQueueChannel();
    if (!channel) return;
    channel.sendToQueue(
      queueName,
      Buffer.from(JSON.stringify({ short_code: shortCode, published_at: new Date().toISOString() })),
      { persistent: true }
    );
    console.log(JSON.stringify({ event: 'queue_event_published', queue: queueName, short_code: shortCode, hostname }));
  } catch (error) {
    console.error(JSON.stringify({ event: 'queue_publish_error', error: error.message, short_code: shortCode, hostname }));
  }
};

app.use((req, res, next) => {
  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const latencyMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    console.log(JSON.stringify({
      method: req.method,
      path: req.path,
      status: res.statusCode,
      latency_ms: Number(latencyMs.toFixed(2)),
      hostname
    }));
  });

  next();
});

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', hostname });
});

const insertRecord = async (value, requestedShortCode = null) => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const shortCode = requestedShortCode || generateShortCode();
    try {
      const result = await pool.query(
        `INSERT INTO demo_records (value, long_url, short_code)
         VALUES ($1, $1, $2)
         RETURNING id, value, long_url, short_code, created_at`,
        [value, shortCode]
      );
      if (redis) await redis.set(cacheKey, JSON.stringify(result.rows[0]), { EX: cacheTtlSeconds });
      return result.rows[0];
    } catch (error) {
      if (error.code !== '23505' || requestedShortCode || attempt === 4) throw error;
    }
  }
};

const getShortUrl = (req, shortCode) => `${req.protocol}://${req.get('host')}/r/${shortCode}`;

const insertRedirectEvent = async (shortCode) => {
  await pool.query('INSERT INTO redirect_events (short_code) VALUES ($1)', [shortCode]);
};

const startAnalyticsWorker = async () => {
  await ensureShortenerSchema();
  const workerApp = express();
  workerApp.use(express.json({ limit: '16kb' }));
  workerApp.get('/health', (_req, res) => res.status(200).json({ status: 'ok', hostname }));
  workerApp.post('/event', async (req, res, next) => {
    try {
      const shortCode = typeof req.body?.short_code === 'string' ? req.body.short_code.trim() : '';
      if (!shortCode) return res.status(400).json({ error: 'Request body must include a short_code.' });
      await insertRedirectEvent(shortCode);
      console.log(JSON.stringify({ event: 'redirect_recorded', short_code: shortCode, hostname }));
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });
  workerApp.post('/events/write', async (req, res, next) => {
    try {
      const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
      if (!value) return res.status(400).json({ error: 'Request body must include a non-empty string value.' });
      await insertRecord(value, req.body?.short_code || null);
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });
  workerApp.use((error, _req, res, _next) => {
    console.error(JSON.stringify({ event: 'analytics_error', error: error.message, hostname }));
    res.status(500).json({ error: 'Internal server error.' });
  });
  const workerServer = workerApp.listen(port, '0.0.0.0', () => {
    console.log(JSON.stringify({ event: 'analytics_started', port, hostname }));
  });
  return workerServer;
};

const startAnalyticsConsumer = async () => {
  await ensureShortenerSchema();
  const channel = await getQueueChannel();
  if (!channel) throw new Error('QUEUE_URL is required for the analytics consumer.');
  await channel.prefetch(25);
  await channel.consume(queueName, async (message) => {
    if (!message) return;
    try {
      const payload = JSON.parse(message.content.toString());
      const shortCode = typeof payload.short_code === 'string' ? payload.short_code.trim() : '';
      if (!shortCode) throw new Error('Queue message is missing short_code.');
      await insertRedirectEvent(shortCode);
      channel.ack(message);
      console.log(JSON.stringify({ event: 'queue_event_consumed', queue: queueName, short_code: shortCode, hostname }));
    } catch (error) {
      console.error(JSON.stringify({ event: 'queue_consume_error', error: error.message, hostname }));
      channel.nack(message, false, false);
    }
  });
  console.log(JSON.stringify({ event: 'analytics_consumer_started', queue: queueName, hostname }));
};

app.post('/write', async (req, res, next) => {
  try {
    const value = typeof req.body?.url === 'string'
      ? req.body.url.trim()
      : typeof req.body?.value === 'string'
        ? req.body.value.trim()
        : '';

    if (!value) {
      return res.status(400).json({ error: 'Request body must include a non-empty url or value string.' });
    }

    try {
      const parsedUrl = new URL(value);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('Unsupported protocol');
    } catch {
      return res.status(400).json({ error: 'url must be a valid http:// or https:// URL.' });
    }

    if (analyticsUrl) {
      const shortCode = generateShortCode();
      void sendWriteEvent(value, shortCode);
      return res.status(201).json({ short_code: shortCode, short_url: getShortUrl(req, shortCode) });
    }
    const record = await insertRecord(value);
    return res.status(201).json({
      short_code: record.short_code,
      short_url: getShortUrl(req, record.short_code)
    });
  } catch (error) {
    return next(error);
  }
});

app.get('/r/:code', async (req, res, next) => {
  try {
    const shortCode = req.params.code;
    let destination;

    if (redis) {
      destination = await redis.get(redirectCacheKey(shortCode));
      if (destination) {
        console.log(JSON.stringify({ event: 'cache_hit', key: redirectCacheKey(shortCode), hostname }));
      } else {
        console.log(JSON.stringify({ event: 'cache_miss', key: redirectCacheKey(shortCode), hostname }));
      }
    }

    if (!destination) {
      const result = await pool.query(
        'SELECT long_url, value FROM demo_records WHERE short_code = $1 LIMIT 1',
        [shortCode]
      );

      if (result.rowCount === 0) return res.status(404).json({ error: 'Short link not found.' });
      destination = result.rows[0].long_url || result.rows[0].value;
      if (redis) await redis.set(redirectCacheKey(shortCode), destination, { EX: cacheTtlSeconds });
    }

    if (queueUrl) {
      void publishRedirectEvent(shortCode);
    } else {
      await sendRedirectEvent(shortCode);
    }
    return res.redirect(302, destination);
  } catch (error) {
    return next(error);
  }
});

app.get('/read', async (_req, res, next) => {
  try {
    if (redis) {
      const cached = await redis.get(cacheKey);
      if (cached) {
        console.log(JSON.stringify({ event: 'cache_hit', key: cacheKey, hostname }));
        return res.status(200).json(JSON.parse(cached));
      }
      console.log(JSON.stringify({ event: 'cache_miss', key: cacheKey, hostname }));
    }
    const result = await pool.query(
      'SELECT id, value, created_at FROM demo_records ORDER BY id DESC LIMIT 1'
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'No rows found.' });
    }

    if (redis) await redis.set(cacheKey, JSON.stringify(result.rows[0]), { EX: cacheTtlSeconds });
    return res.status(200).json(result.rows[0]);
  } catch (error) {
    return next(error);
  }
});

if (queueUrl) {
  app.get('/analytics', async (_req, res, next) => {
    try {
      const [countResult, recentResult] = await Promise.all([
        pool.query('SELECT COUNT(*)::int AS total_clicks FROM redirect_events'),
        pool.query(
          'SELECT short_code, clicked_at FROM redirect_events ORDER BY clicked_at DESC LIMIT 10'
        )
      ]);
      return res.status(200).json({
        total_clicks: countResult.rows[0].total_clicks,
        recent_clicks: recentResult.rows
      });
    } catch (error) {
      return next(error);
    }
  });
}

app.use((error, _req, res, _next) => {
  console.error(JSON.stringify({ error: error.message, hostname }));
  res.status(500).json({ error: 'Internal server error.' });
});

let server;
if (isAnalyticsWorker) {
  startAnalyticsWorker().then((workerServer) => { server = workerServer; });
} else if (isAnalyticsConsumer) {
  startAnalyticsConsumer().catch((error) => {
    console.error(JSON.stringify({ event: 'analytics_consumer_startup_error', error: error.message, hostname }));
    process.exit(1);
  });
} else {
  const startApp = async () => {
    await ensureShortenerSchema();
    if (redis) await redis.connect();
    server = app.listen(port, '0.0.0.0', () => {
      console.log(JSON.stringify({ event: 'server_started', port, hostname }));
    });
  };
  startApp().catch((error) => {
    console.error(JSON.stringify({ event: 'startup_error', error: error.message, hostname }));
    process.exit(1);
  });
}

const shutdown = async (signal) => {
  console.log(JSON.stringify({ event: 'shutdown', signal, hostname }));
  if (!server) return;
  server.close(async () => {
    if (redis) await redis.quit().catch(() => {});
    if (queueChannel) await queueChannel.close().catch(() => {});
    if (queueConnection) await queueConnection.close().catch(() => {});
    await pool.end();
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
