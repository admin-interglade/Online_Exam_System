# Observability overhead (metrics and tracing)

Evidence for the acceptance criteria "monitoring overhead is measured" and "telemetry collection
does not significantly affect API performance" of `docs/apm-tracing-metrics-api.md`. Two scripts,
both reproducible, neither touching a database or the network (only a local named pipe):

```
npm run observability:load-test          # end to end, 1,000 concurrent connections
npx tsx scripts/observability-microbench.ts   # the cost of each telemetry piece in CPU time
```

**Machine:** Windows 11 laptop (8 logical cores, i7-1165G7, 16 GB), Node v22.17.1, the server, four
client processes and the other work of the day on the same machine. **That machine was shared and
noisy** (other test and build processes ran during the measurements), so the end-to-end numbers vary
by 30% or more between identical runs. Read the micro-benchmark for what each piece costs and the
load test for "nothing breaks and nothing fails at 1,000 connections"; neither is a substitute for a
test on the real deployment (see "What this does not show").

## What each piece costs (micro-benchmark, 100,000 iterations each, one process)

| Piece | CPU per call |
| --- | --- |
| empty loop (baseline) | 0.16 µs |
| Metrics for one request: counter + histogram + gauge | 3.9 µs |
| A legacy `oes_queue_*` metric fanned out to the contract metric | 2.7 µs |
| `withSpan` while tracing is off (no-op tracer) | 1.4 µs |
| `withSpan` at sampling ratio 0 (spans created, never recorded) | 3.1 µs |
| `withSpan` at ratio 0.1 (production setting) | 3.9 µs |
| `withSpan` at ratio 1 (every request recorded) | 9.5 µs |
| Two nested spans + trace-context injection at ratio 0 / 0.1 / 1 | 5.5 / 8.0 / 19.5 µs |

A request that makes the three spans (request, service, database) and the metrics costs roughly
**20 µs of CPU at the production ratio and 40 to 60 µs when every request is recorded**, against
about a millisecond of CPU for the request itself and a database round trip of several milliseconds.
Exporting is batched and off the request path: the exporter-failing run below shows a dead
Collector costs nothing the request can see.

## End to end (1,000 concurrent connections, 16,000 requests, answer-save style requests)

The server runs the real correlation, metrics, request-logger and context middleware, the real
logger (INFO, sanitizer included) and one instrumented service call per request.

| Run | req/s | p50 ms | p95 ms | p99 ms | failed | RSS MB | server CPU µs/request |
| --- | --- | --- | --- | --- | --- | --- | --- |
| off (no metrics, no tracing) | 749 | 709 | 2,342 | 9,981 | 0 | 265 | 1,095 |
| metrics | 800 | 523 | 3,700 | 10,478 | 0 | 267 | 852 |
| metrics + tracing, ratio 1 | 573 | 1,097 | 3,237 | 12,219 | 0 | 287 | 1,282 |
| metrics + tracing, ratio 0.1 | 696 | 951 | 2,683 | 9,053 | 0 | 287 | 1,199 |
| metrics + tracing, ratio 0 | 684 | 873 | 3,269 | 8,850 | 0 | 286 | 1,146 |
| tracing, exporter failing every batch | 804 | 892 | 1,686 | 6,331 | 0 | 294 | 1,106 |

How to read it honestly:

* **No request failed in any run**, including the run whose exporter fails every batch: a dead
  telemetry backend does not reach the exam traffic.
* The absolute latency (p50 about 500 to 1,100 ms) is the saturated laptop: 1,000 connections are
  served by one Node process while four load-generator processes and other work compete for eight
  cores. It is not the latency of the application.
* The **differences between runs are inside the noise** of this machine: the "metrics" run was
  *faster* than "off" (107% throughput) and the failing-exporter run also beat it, which cannot be
  the telemetry. An earlier identical series (20,000 requests) showed metrics at 97% of the
  baseline throughput and tracing at 56 to 62%, a second series 78% and 69%. What the repeated runs
  support: **metrics add a few percent at most; tracing at ratio 1 adds a visible but bounded cost
  (the best estimate is +50 to +190 µs of server CPU per request, 5 to 20%), and at the production
  ratio of 0.1 about half of that.** The micro-benchmark above is the cleaner measurement of the
  same thing and points to the same order of magnitude or lower.
* Memory: tracing adds about 20 MB of resident memory (the SDK and the span queue, capped at 2,048
  spans); metrics add almost none (series are capped at 2,000 per metric).

## Decisions that follow

* Metrics are on by default (outside staging/production); the overhead is a few microseconds per
  request.
* Tracing is **off by default** and sampled at **0.1** in staging/production. Run it at ratio 1 only
  when a Collector with tail sampling is in place and the extra tens of microseconds per request
  are acceptable (they are small against the database round trip, but they are not zero).
* Telemetry failures are swallowed on the request path (recording never throws; exports run in a
  batch processor) and counted in `oes_telemetry_export_failures_total`.

## What this does not show

* A test on the **real deployment**: this laptop is not the production topology, a database
  and Redis were not part of the end-to-end run, and no real Collector or Prometheus was running.
  Repeat `observability:load-test` (and the exam-day rehearsal) on staging and compare the API p95
  with telemetry off and on before an exam; the thresholds in `ops/observability/prometheus/alerts.yml`
  are starting points for the same reason.
* The cost of a **scrape** of `/metrics`: it renders the registry (a few hundred series) and runs
  the active-session query (cached 15 s) and, with Redis, an `INFO` call (cached 30 s). It is
  rate limited with the rest of the API and a scrape every 15 s is negligible.
* Dashboards and alert rules were validated as JSON/YAML and against the metric names, not run
  against a live Prometheus or Grafana.
