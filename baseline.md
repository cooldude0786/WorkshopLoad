# v0 Baseline

Official baseline recorded on 2026-11-22.

## Official run

- Load: 100 VUs, 60 seconds, approximately 80% `GET /read` and 20% `POST /write`
- App CPU: plateaued at the `0.5`-core Compose limit; peak `53.80%`, 14 samples near the limit
- PostgreSQL CPU: peak `4.91%`; not the bottleneck
- p50 latency: `290.26 ms`
- p95 latency: `424.56 ms`
- p99 latency: `689.02 ms`
- Errors: `0` (`0.00%`)
- Failure mode: latency; requests queue behind the CPU-constrained app
- First bottleneck: app CPU
- Verdict: `v0 FAILS CONVINCINGLY`

Evidence: `artifacts/v0-load/run-20261122T132147Z/summary.txt`

## Repeatability gate

The second complete run landed in the same neighborhood:

| Metric | Run 1 | Run 2 |
|---|---:|---:|
| Requests | 16,625 | 17,482 |
| App CPU peak | 53.80% | 51.12% |
| App CPU plateau | YES | YES |
| PostgreSQL CPU peak | 4.91% | 8.51% |
| p50 | 290.26 ms | 283.03 ms |
| p95 | 424.56 ms | 401.37 ms |
| p99 | 689.02 ms | 559.96 ms |
| Errors | 0.00% | 0.00% |

Run 2 p95 was approximately 5.5% lower than run 1, while both runs showed the same CPU plateau and zero errors. No warm-up adjustment is required for this baseline gate.

Evidence: `artifacts/v0-load/run-20261122T132614Z/summary.txt`

## What this baseline establishes

The single app container, limited to `0.5` CPU, is the first saturated resource. PostgreSQL remains comparatively idle, but app latency rises from the approximately `6 ms` manual baseline to roughly `400–425 ms` at p95 under this workload.

Later architecture versions should be compared against this workload and these measurements. A higher-volume 10k-VU profile has not been run or validated by this baseline.

## Manual-vs-loaded observation

- `/read` manual, no load: approximately `6 ms`
- `/read` during the 10k-VU k6 run: approximately `2 seconds` as observed in the browser
- Cause: the request queues behind the saturated `0.5`-core app; the endpoint itself is not intrinsically slow
- Teaching artifact: **same code, instant → 2 seconds → instant as load starts and stops**

This observation is also the Stage 0 demo script. It sets up v1: after adding replicas, the same `/read` request under load should improve, which can then be tested against this baseline.

## Superseded timeout-based load results

The following historical 10k-VU results are superseded because they were measured with a short request timeout. Their error rates included client/connection timeouts and must not be used as the valid cross-version baseline.

> SUPERSEDED — measured with a 5s timeout; error rates were timeouts, not server errors. See latency-measured sections for the valid baseline.

- v0: RPS approximately `965.73`, overall p95 `4.85s`, successful-response p95 `3.20s`, timeout rate `73.22%`.
- v1 before Nginx capacity tuning: RPS approximately `4,069`, successful-response p95 `1.02s`, error rate `84.86%`.
- v1 after Nginx capacity tuning: RPS approximately `1,354`, successful-response p95 `4.53s`, error rate `69.60%`, timeout rate `25.60%`.

## v0 (latency-measured)

Status: pending rerun with the updated `loadtest/loadtest.js`. Docker is unavailable in the current execution environment, so no valid latency-measured numbers are recorded yet.

Required fields: p50, p95, p99 latency for all requests; RPS; true server-error rate; app CPU peak/plateau; PostgreSQL CPU peak; bottleneck verdict; artifact path.

## v1 (latency-measured)

Status: pending rerun with the updated `loadtest/loadtest.js`. Docker is unavailable in the current execution environment, so no valid latency-measured numbers are recorded yet.

Required fields: p50, p95, p99 latency for all requests; RPS; true server-error rate; app CPU peak/plateau; PostgreSQL CPU peak; bottleneck verdict; artifact path.

From this point, all versions are compared on p50/p95/p99 latency and RPS, not error rate. True error rate should stay near zero unless the server actually fails.

## V1 10k (Stress Test)

Official latency-measured V1 run recorded on 2026-12-02 with three app replicas behind Nginx. The load-test write payload was corrected to send valid URLs (`https://example.com/load-${__VU}-${__ITER}`), so write failures in this run represent system behavior rather than invalid test data.

| Metric | V1 final, 10k VUs | Recorded V0 reference, 100 VUs |
|---|---:|---:|
| All-request p50 | `7,042.20 ms` | `290.26 ms` |
| All-request p95 | `18,984.38 ms` | `424.56 ms` |
| All-request p99 | `42,067.50 ms` | `689.02 ms` |
| RPS | `697.90` | not recorded in the V0 verification summary |
| True error rate | `58.02%` | `0.00%` |

V1 successful-response latency:

- p50: `3,895.58 ms`
- p95: `14,856.70 ms`
- p99: `25,488.66 ms`

The V1 run completed `260,008` requests at `10,000` VUs. Nginx reported `0` occurrences of `no live upstreams`, so the high error rate was not caused by the classic Nginx health-check 502 storm. The system instead became severely latency-bound under the 10k workload, with many failed requests and a p99 of approximately `42.07 seconds`. Note: the existing `true_error_rate` metric in `loadtest.js` counts every non-2xx response, not only 5xx responses; this is the value emitted by the official runner.

Artifacts:

- Summary: `artifacts/loadtest/v1/20261202T150417Z/summary-v1-baseline-v1-final-20261202T150417Z.json`
- Docker stats: `artifacts/loadtest/v1/20261202T150417Z/docker-stats.csv`

This section supersedes earlier V1 numbers for workshop comparison. The V0 figures in the table are the repository's recorded 100-VU reference; a directly comparable latency-measured V0 10k run is not currently recorded in this repository.

## V1 1k Baseline

Official V1 workshop baseline at `1,000` VUs for `60 seconds`, using the corrected valid-URL write payload and the unchanged 80/20 read/write mix. All requests completed successfully.

| Metric | V1 1k baseline |
|---|---:|
| All-request p50 | `603.31 ms` |
| All-request p95 | `3,200.00 ms` |
| All-request p99 | `11,980.00 ms` |
| Successful-response p50 | `603.31 ms` |
| Successful-response p95 | `3,200.00 ms` |
| Successful-response p99 | `11,980.00 ms` |
| RPS | `860.02` |
| True error rate | `0.00%` |
| Nginx `no live upstreams` | `0` |

The run completed `53,261` requests with both `GET /read` and `POST /write` checks at `100%`. Compared with the V1 10k stress test, the 1k run sustained zero errors and substantially lower latency; the 10k run demonstrates the point where V1 is pushed beyond its comfortable operating range.

Artifacts:

- Summary: `artifacts/loadtest/v1/20261202T152116Z/summary-v1-baseline-v1-1k-final-20261202T152116Z.json`
- Docker stats: `artifacts/loadtest/v1/20261202T152116Z/docker-stats.csv`
