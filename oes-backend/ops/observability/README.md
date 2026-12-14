# OES observability pack: metrics, dashboards, alerts and traces

Deliverables of `docs/apm-tracing-metrics-api.md`. Everything here is configuration to hand to the
approved platform; **nothing is applied automatically** and nothing here talks to a real service.
It complements the logging pack in `../logging/` (OES-115): metrics tell you *that* something is
wrong, traces *where*, logs *why*, and one id links all three.

```
React app ──traceparent──▶ API ──▶ PostgreSQL / Redis / provider calls
                            │
                            ├─ GET /metrics (Prometheus, bearer token) ──▶ Prometheus ──▶ Grafana + alerts
                            ├─ OTLP traces ──▶ OpenTelemetry Collector (tail sampling) ──▶ tracing backend
                            └─ JSON logs (traceId, spanId, correlationId, requestId) ──▶ log platform
```

## Files

| Path | What it is |
| --- | --- |
| `prometheus/prometheus.yml` | Scrape configuration (API with bearer token, node/cAdvisor/kube-state/postgres/redis exporters). |
| `prometheus/alerts.yml` | 30 alert rules: 5xx, latency, timeouts, auth failures, submission/answer-save/sync failures, evaluation backlog, queue depth/age, dead letters, worker failures, DB pool, slow queries, deadlocks, Redis, cache hit rate, payments, notifications, restarts, telemetry export. |
| `otel-collector/config.yaml` | Collector: OTLP in, memory limit, privacy attribute deletes, tail sampling (all errors, all slow, 10% baseline), batch, OTLP out. |
| `grafana/dashboards/*.json` | The six dashboards (below). Import them in Grafana, or provision the folder. |
| `grafana/generate-dashboards.mjs` | Regenerates the dashboards: `node ops/observability/grafana/generate-dashboards.mjs`. |

## The six dashboards

| Dashboard (uid) | Answers |
| --- | --- |
| API Performance (`oes-api-performance`) | Request rate, p50/p95/p99, error rate, 4xx/5xx, slowest and busiest routes. Filters: environment, service, route, method, status. |
| Exam Operations (`oes-exam-operations`) | Active sessions by level (server state), starts, answers saved and success rate, sync, submissions by type, auto-submit, resumes, interruptions, disconnects, proctoring, snapshots, evaluation backlog. |
| Queue and Workers (`oes-queue-workers`) | Depth, oldest message age, publish/consume rate, processing p95, retries, dead letters, consumers, worker jobs/duration/health. |
| Database and Cache (`oes-database-cache`) | Pool connections and waiting, query latency, slow queries, transactions, lock waits, deadlocks, cache hit rate and latency, Redis clients/memory/evictions. |
| Infrastructure (`oes-infrastructure`) | CPU, memory, event loop lag, restarts, pods, replicas and autoscaling, node CPU/memory/disk/network, exporters for PostgreSQL, Redis, SQS. |
| Business Metrics (`oes-business-metrics`) | Logins and success rate, registrations, exam activity, qualification rate, payments and success rate, gateway latency, notification delivery. Aggregates only. |

### Prerequisites (not part of the application)

* Application panels need only Prometheus scraping `/metrics`.
* The Infrastructure dashboard needs `node_exporter`, cAdvisor, `kube-state-metrics`, the
  PostgreSQL and Redis exporters, and, on AWS, the CloudWatch exporter (`aws_rds_*`,
  `aws_elasticache_*`, `aws_sqs_*`). Panels without their exporter stay empty; nothing else breaks.
* Process panels (`process_*`, `nodejs_*`) come from the Node.js default metrics the API exports.

## Turn it on

1. **Metrics** (default on outside staging/production). In staging/production set
   `METRICS_TOKEN` (32+ characters, from the secret store); optionally `METRICS_ALLOWED_CIDRS`
   to the Prometheus addresses. Store the same token for Prometheus as
   `/etc/prometheus/secrets/oes-metrics-token`. Check:
   `curl -H "Authorization: Bearer $TOKEN" https://api.example.com/metrics | head`.
   Without a token the endpoint answers only to the local host; disabled, it answers 404.
2. **Traces** (default off). Run a Collector, then set `OTEL_ENABLED=true`,
   `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318`, `OTEL_SERVICE_NAME` and, if wanted,
   `OTEL_TRACES_SAMPLER_RATIO`. The SDK loads before the app (`src/telemetry.ts`); an unreachable
   Collector never affects a request (exports are dropped and counted in
   `oes_telemetry_export_failures_total`).
3. **Dashboards and alerts**: import the JSON files; load `alerts.yml` as a rule file; route the
   `severity: page` / `warn` labels in Alertmanager.
4. **Browser**: the React app sends aggregated timings to `POST /api/v1/client-telemetry`
   (`VITE_TELEMETRY_ENABLED=false` turns it off) and a W3C `traceparent` on API calls.

## Trace to log, and back

Every log line written inside a request or worker carries `traceId`, `spanId`, `correlationId` and
`requestId`; the API returns `X-Trace-Id` (only when tracing is on) next to `X-Correlation-ID`.

* **Trace to logs**: take the trace id and search the log platform for `traceId:"<id>"`
  (OpenSearch/Kibana), `{...} | json | traceId="<id>"` (Loki), or `fields @message | filter traceId
  = "<id>"` (CloudWatch Logs Insights). Spans also carry `oes.correlation_id` / `oes.request_id`.
* **Logs to trace**: in Grafana add a Loki *derived field* with the regex
  `"traceId":"(\w+)"` linking to the tracing data source, or use the trace id in the APM search.
* **A browser report** ("Reference: cor_...") is found by `correlationId`; the same operation's
  trace is the one with `oes.correlation_id` set to it.
* **A queue message** keeps the trace: the worker's span is a child of the request that wrote the
  outbox event, so one trace shows the request, the database, the queue and the worker.

## What may (and may not) be in telemetry

* Metric labels are route **templates**, methods, status codes and enums. The recorder drops any
  label a metric does not declare and replaces id-like values (UUIDs, long numbers). Never a user,
  student, attempt, exam or session id.
* Span attributes pass an allow-list (`src/observability/span-attributes.ts`); error spans carry
  the error class and a short code, never the message (messages can hold values). Database spans
  carry the operation (`select`, `update` ...), never SQL text or parameters.
* The Collector deletes `db.statement`, `url.full`, `http.url`, `authorization`, `cookie`,
  `enduser.id` and similar attributes even if a future change adds them.
* The browser sends only counts and bucketed timings under an allow-listed label set; never
  question content, answers, tokens, payment data, snapshots or personal identifiers.
* `/metrics` and `/health/*` expose no business data; `/metrics` needs the bearer token.

## Sampling and retention

* Metrics are not sampled. Traces: head ratio in the API (`OTEL_TRACES_SAMPLER_RATIO`, 0.1 in
  staging/production), then the Collector's tail sampler. A head sampler cannot know a request will
  fail: to keep **every** error and slow trace, run the API at ratio 1 and let the tail sampler
  decide, if the Collector can take the volume (the load test in `docs/apm-performance.md` shows
  the application-side cost of ratio 1).
* Suggested retention (to confirm with the business): metrics 15 days raw + 13 months downsampled,
  traces 7 days (errors 30), dashboards and alert history per platform policy. Telemetry access is
  restricted by the platform's RBAC (Grafana teams/folders, the tracing backend's roles); the
  application exposes no telemetry-reading API.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `/metrics` is 404 | `METRICS_ENABLED=false`, or a deployed environment without `METRICS_TOKEN`. |
| `/metrics` is 401 | Token mismatch (the response never says which side is wrong). |
| `/metrics` is 403 | The scraper's address is outside `METRICS_ALLOWED_CIDRS`, or (no token) it is not the local host. |
| No traces | `OTEL_ENABLED=true`? Collector reachable? `oes_telemetry_export_failures_total` increasing? Sampling ratio? |
| Trace stops at the queue | The event was written outside a request/worker, or the broker row predates migration `202612220001_trace_context`. |
| A dashboard is empty | The variables `environment`/`service` come from `http_requests_total`; check the scrape job and labels. |
| High series count | `db`/`http` series are bounded (2,000 per metric); look at `droppedLabelCount` in tests and the `route="unmatched"` series. |

## Metric catalogue

The authoritative list (names, types, labels) is `src/observability/metric-catalog.ts`; the
contract is `docs/apm-tracing-metrics-api.md`. Legacy `oes_queue_*` and `oes_cache_*` names (from
`docs/message-queue.md` and `docs/caching.md`) are still exported and also feed the contract names.
