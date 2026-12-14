# Alerting: validation evidence

What was checked for the alerting, on-call and incident-response work (docs/alerting-operations-api.md),
how, and what could **not** be checked. Numbers come from one development laptop, not from production-like
infrastructure.

## What was run

| Check | How | Result |
| --- | --- | --- |
| Rules of thresholds, severity, lifecycle, exam-window state machine, webhook normalization, dashboard arithmetic | `tests/unit/operations-rules.test.ts` (27 tests) | pass |
| Structure of `ops/alerting` (YAML parses, 183 generated rules cover every catalog alert at 3 levels, exam variants one severity higher and window-guarded, severity/links/runbook on every rule, routing only to defined receivers, maintenance never suppresses security or critical availability alerts, secrets only as files), the 9 runbooks and 4 operations documents | `tests/unit/alerting-config-files.test.ts` (26 tests) | pass |
| API behaviour on PostgreSQL: webhook (token, 404 when off, size limit, idempotency, concurrent first delivery, sanitization), auto incidents, alert and incident lifecycle, permissions, maintenance windows and their gauges, configurable thresholds and their gauges, exam-window state and gauges, readiness, dashboard shape | `tests/integration/operations.test.ts` (24 tests, throwaway PostgreSQL 17) | pass, also on a database that already holds earlier runs |
| Load: webhook, dashboard, and the effect of a webhook storm on another request | `npm run alerting:load-test` (below) | see below |

**Not run (not available on the development machine):** `promtool check rules`, `promtool test rules
ops/alerting/tests/*.yml` (the four unit tests there were written by hand and have **never been executed**),
`amtool check-config`, a real Prometheus, Alertmanager, Grafana, PagerDuty, Slack or SMTP. The generated PromQL
was reviewed, not evaluated. Before relying on the alerts: run the two promtool commands, then do a controlled
test (lower one threshold in the portal, watch the alert fire, reach PagerDuty/Slack, appear in the portal
Alert dashboard and clear).

## Load test

`scripts/alerting-load-test.ts` starts the real application on a named pipe against a throwaway PostgreSQL
database and drives it from 2 or 4 separate client processes with keep-alive connections (loopback TCP on
Windows refuses a few hundred simultaneous connects, which would measure the operating system). 10,000
requests per phase.

- **webhook**: Alertmanager deliveries (bearer token, upsert by fingerprint), re-deliveries of 50 firing alerts
  (5 of them P1, so they own incidents).
- **dashboard**: `GET /admin/operations/exam-dashboard`.
- **ping-idle / ping-storm**: a cheap public request (`GET /health/live`, standing in for any request) with
  half the connections, alone and while the other half runs a webhook storm.

Machine: Intel Core i7-1165G7 (8 logical cores), 15.7 GB, Windows 11, Node 22.17. The load generators, the
server and PostgreSQL all share this machine, so latency figures at 1,000 connections mostly show the machine
and the database connection pool, not the code path. The database pool is the application's default size.

### 100 concurrent connections

| Phase | req/s | p50 ms | p95 ms | p99 ms | failed |
| --- | ---: | ---: | ---: | ---: | ---: |
| webhook | 291 | 239 | 412 | 576 | 0 |
| dashboard | 673 | 88 | 128 | 146 | 0 |
| ping, alone | 763 | 35 | 51 | 56 | 0 |
| ping, during a webhook storm | 246 | 40 | 63 | 79 | 0 |
| webhook, during the ping load | 246 | 115 | 164 | 1004 | 0 |

After the run: 50 open alert rows for the 50 distinct alerts, 20,000 deliveries counted for 20,000 answered
200 (no delivery lost or double counted), 5 incidents for the 5 P1 alerts.

### 1,000 concurrent connections

| Phase | req/s | p50 ms | p95 ms | p99 ms | failed |
| --- | ---: | ---: | ---: | ---: | ---: |
| webhook | 253 | 2436 | 8944 | 10715 | 256 (2.6%) |
| dashboard | 308 | 1377 | 9088 | 11678 | 0 |
| ping, alone (500 connections) | 414 | 387 | 641 | 2352 | 0 |
| ping, during a webhook storm (500 + 500) | 162 | 427 | 1365 | 8205 | 0 |
| webhook, during the ping load | 162 | 1243 | 6339 | 12753 | 582 (5.8%) |

After the run: 50 open alert rows for 50 distinct alerts, 19,162 deliveries counted for 19,162 answered 200,
5 incidents. The failures are all `500` with `timeout exceeded when trying to connect`: 1,000 simultaneous
webhooks queue for the database pool and some wait longer than the 5 s connect timeout. **A refused delivery
is not a lost alert**: Alertmanager retries failed webhooks and the update is idempotent (a retry is counted
once). Real traffic is a few deliveries a minute, three orders of magnitude below this storm.

### What this shows, honestly

- **Correctness under concurrency**: no duplicate alert rows and no lost or double-counted delivery at either
  load, including the first delivery of a new alert arriving many times at once (found and fixed during this
  work: a racing first delivery used to skip its count).
- **The alerting endpoints are not on the exam path** and a webhook storm does slow a cheap request on the same
  process (p95 51 ms to 63 ms at 100 connections; 641 ms to 1365 ms at 500+500 connections on this shared
  machine). The exam API and the alerting endpoints share one process and one database pool: if that matters at
  your scale, run alerting traffic against a separate instance (the Alertmanager webhook URL can point to a
  dedicated API deployment) and raise the pool. The webhook is rate limited (`OPS_WEBHOOK_RATE_LIMIT_PER_MINUTE`,
  default 240 per address) so a misbehaving sender cannot do this in production.
- **The dashboard** shares one computation between simultaneous requests and caches it for 5 seconds; before this
  was added 1,000 simultaneous requests exhausted the pool (813 of 10,000 failed), now none failed. Its latency at
  1,000 connections is dominated by the single process, not the queries.
- Alerting failures never fail an exam request: the webhook, dashboard and readiness endpoints are separate
  routes; the gauges are refreshed in the metrics scrape and a failure there only leaves the last values; the
  exam-window job logs and continues.
- **Not measured**: overhead of the threshold/exam-window gauges at scrape time with real Prometheus scraping,
  alert delivery latency to PagerDuty/Slack, behaviour with several API instances (the window sync and the state
  transition are guarded by an update that only one instance wins, covered by design but not by a multi-process test).

Reproduce:

```
# a throwaway PostgreSQL database only
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55439/oes_load \
  REQUESTS=10000 CONCURRENCY=1000 CLIENTS=4 npm run alerting:load-test
```

Environment variables: `PHASES=webhook,dashboard,ping-idle,ping-storm` to run some phases, `LOAD_LOG=error` to see
server errors. A named pipe has no client address, so express-rate-limit logs a validation warning per request
in this harness; it does not affect the results.
