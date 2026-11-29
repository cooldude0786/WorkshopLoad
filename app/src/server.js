const express = require('express');
const os = require('os');
const http = require('http');
const { Pool } = require('pg');
const { createClient } = require('redis');

const app = express();
const port = Number(process.env.PORT || 3000);
const hostname = os.hostname();
const isAnalyticsWorker = process.env.ROLE === 'analytics';
const redisUrl = process.env.REDIS_URL || '';
const analyticsUrl = process.env.ANALYTICS_URL || '';
const cacheTtlSeconds = Number(process.env.CACHE_TTL_SECONDS || 60);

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
if (redisUrl && !isAnalyticsWorker) {
  redis = createClient({ url: redisUrl });
  redis.on('error', (error) => console.error(JSON.stringify({ event: 'redis_error', error: error.message, hostname })));
}

app.use(express.json({ limit: '16kb' }));

const cacheKey = 'demo_records:latest';

const sendWriteEvent = (value) => new Promise((resolve) => {
  if (!analyticsUrl) return resolve();
  const target = new URL('/events/write', analyticsUrl);
  const body = JSON.stringify({ value });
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

const insertRecord = async (value) => {
  const result = await pool.query(
    'INSERT INTO demo_records (value) VALUES ($1) RETURNING id, value, created_at',
    [value]
  );
  if (redis) await redis.set(cacheKey, JSON.stringify(result.rows[0]), { EX: cacheTtlSeconds });
  return result.rows[0];
};

const startAnalyticsWorker = async () => {
  const workerApp = express();
  workerApp.use(express.json({ limit: '16kb' }));
  workerApp.get('/health', (_req, res) => res.status(200).json({ status: 'ok', hostname }));
  workerApp.post('/events/write', async (req, res, next) => {
    try {
      const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
      if (!value) return res.status(400).json({ error: 'Request body must include a non-empty string value.' });
      await insertRecord(value);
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

app.post('/write', async (req, res, next) => {
  try {
    const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';

    if (!value) {
      return res.status(400).json({ error: 'Request body must include a non-empty string value.' });
    }

    if (analyticsUrl) {
      void sendWriteEvent(value);
      return res.status(201).json({ id: null, value, created_at: null });
    }
    return res.status(201).json(await insertRecord(value));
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

app.use((error, _req, res, _next) => {
  console.error(JSON.stringify({ error: error.message, hostname }));
  res.status(500).json({ error: 'Internal server error.' });
});

let server;
if (isAnalyticsWorker) {
  startAnalyticsWorker().then((workerServer) => { server = workerServer; });
} else {
  const startApp = async () => {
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
    await pool.end();
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
