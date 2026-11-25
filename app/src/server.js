const express = require('express');
const os = require('os');
const { Pool } = require('pg');

const app = express();
const port = Number(process.env.PORT || 3000);
const hostname = os.hostname();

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

app.use(express.json({ limit: '16kb' }));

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

app.post('/write', async (req, res, next) => {
  try {
    const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';

    if (!value) {
      return res.status(400).json({ error: 'Request body must include a non-empty string value.' });
    }

    const result = await pool.query(
      'INSERT INTO demo_records (value) VALUES ($1) RETURNING id, value, created_at',
      [value]
    );

    return res.status(201).json(result.rows[0]);
  } catch (error) {
    return next(error);
  }
});

app.get('/read', async (_req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT id, value, created_at FROM demo_records ORDER BY id DESC LIMIT 1'
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'No rows found.' });
    }

    return res.status(200).json(result.rows[0]);
  } catch (error) {
    return next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(JSON.stringify({ error: error.message, hostname }));
  res.status(500).json({ error: 'Internal server error.' });
});

const server = app.listen(port, '0.0.0.0', () => {
  console.log(JSON.stringify({ event: 'server_started', port, hostname }));
});

const shutdown = async (signal) => {
  console.log(JSON.stringify({ event: 'shutdown', signal, hostname }));
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
