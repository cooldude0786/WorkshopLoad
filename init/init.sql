CREATE TABLE IF NOT EXISTS demo_records (
  id BIGSERIAL PRIMARY KEY,
  value TEXT NOT NULL,
  short_code TEXT,
  long_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS demo_records_created_at_idx
  ON demo_records (created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS demo_records_short_code_idx
  ON demo_records (short_code)
  WHERE short_code IS NOT NULL;

INSERT INTO demo_records (value)
SELECT seed.value
FROM (VALUES
  ('seed row 1: baseline read workload'),
  ('seed row 2: persisted in PostgreSQL'),
  ('seed row 3: newest row is returned by GET /read'),
  ('seed row 4: ready for workshop traffic')
) AS seed(value)
WHERE NOT EXISTS (SELECT 1 FROM demo_records);
