/*
 * This script is the constant test across v0–v4. It measures latency, not timeouts. Do not change it between versions.
 *
 * The runner invokes this same file twice: once for the excluded 60-second
 * warm-up phase, then once for the measured ramp/hold/ramp-down profile.
 */
import http from 'k6/http';
import { Rate } from 'k6/metrics';
import { check } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://nginx:80').replace(/\/$/, '');
const SAFETY_TIMEOUT = __ENV.SAFETY_TIMEOUT || '300s';
const TEST_PHASE = __ENV.TEST_PHASE || 'measured';
const TEST_MODE = __ENV.TEST_MODE || 'default';
const LIVE_DEMO_DURATION = __ENV.LIVE_DEMO_DURATION || '3m';
const VERSION_LABEL = __ENV.VERSION_LABEL || 'unlabelled';
const RUN_LABEL = __ENV.RUN_LABEL || 'unlabelled';

// This is the authoritative error metric for the workshop: HTTP responses
// outside 2xx. A status of 0 means no HTTP response was received and is not
// counted as a server error here.
export const true_error_rate = new Rate('true_error_rate');

export const options = TEST_MODE === 'live-demo'
  ? {
      scenarios: {
        live_demo: {
          executor: 'constant-arrival-rate',
          rate: 500,
          timeUnit: '1s',
          duration: LIVE_DEMO_DURATION,
          preAllocatedVUs: 50,
          maxVUs: 1000,
          gracefulStop: '30s',
        },
      },
      tags: {
        version: VERSION_LABEL,
        run_label: RUN_LABEL,
        phase: 'live-demo',
      },
    }
  : TEST_PHASE === 'warmup'
  ? {
      scenarios: {
        warmup: {
          executor: 'constant-vus',
          vus: 50,
          duration: '60s',
          gracefulStop: '120s',
        },
      },
      tags: {
        version: VERSION_LABEL,
        run_label: RUN_LABEL,
        phase: 'warmup',
      },
    }
  : {
      stages: [
        { target: 10000, duration: '3m' },
        { target: 10000, duration: '2m' },
        { target: 0, duration: '1m' },
      ],
      gracefulStop: '120s',
      tags: {
        version: VERSION_LABEL,
        run_label: RUN_LABEL,
        phase: 'measured',
      },
    };

function record(response, name) {
  const isTrueServerError = response.status !== 0
    && (response.status < 200 || response.status >= 300);
  true_error_rate.add(isTrueServerError ? 1 : 0);

  check(response, {
    [`${name} is 2xx`]: (result) => result.status >= 200 && result.status < 300,
  });
}

export default function () {
  // Four reads followed by one write gives a deterministic 80/20 mix per VU.
  if ((__ITER % 5) < 4) {
    const response = http.get(`${BASE_URL}/read`, {
      timeout: SAFETY_TIMEOUT,
      tags: { operation: 'read' },
    });
    record(response, 'GET /read');
    return;
  }

  const response = http.post(
    `${BASE_URL}/write`,
    JSON.stringify({ value: `https://example.com/load-${__VU}-${__ITER}` }),
    {
      timeout: SAFETY_TIMEOUT,
      headers: { 'Content-Type': 'application/json' },
      tags: { operation: 'write' },
    },
  );
  record(response, 'POST /write');
}
