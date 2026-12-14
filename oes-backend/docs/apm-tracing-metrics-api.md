# APM, metrics dashboards and distributed tracing

Contract for backend AND frontend. Builds on [observability.md](observability.md) and
[structured-logging-api.md](structured-logging-api.md) (OES-115). Reuse: the `MetricsRecorder`
interface (`src/observability/metrics.ts`, a no-op today, already injected into the app, cache,
queue consumer), the health registry, `src/queue/queue.metrics.ts`/`queue.monitor.ts`, the
request-context (AsyncLocalStorage) and the logger mixin. Do not create parallel systems.

## Decisions (confirm with the business)

1. **Tracing: OpenTelemetry** (`@opentelemetry/api` always; SDK + OTLP/HTTP exporter + the
   http/express/pg/ioredis(or the redis client in use) instrumentations only when enabled). Off by
   default: `OTEL_ENABLED=false`; when on: `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME`
   (default `oes-api`; workers in the same process use child spans with `service.component`),
   `OTEL_TRACES_SAMPLER_RATIO` (default 0.1 in production, 1.0 elsewhere; errors and slow requests
   (> 2 s) are always kept via a parent-based + error-aware policy where the SDK allows, else
   document the limitation). The SDK must be loaded before the app (a `src/telemetry.ts` imported
   first from `server.ts`). Telemetry failures never affect requests (exporter errors swallowed and
   counted in `oes_telemetry_export_failures_total`).
2. **Span coverage**: HTTP server span per request (name `METHOD route-template`), Express
   middleware/controller spans only as the instrumentation gives them, manual spans for business
   services via a tiny helper `withSpan(name, attrs, fn)` on the critical paths (exam start,
   paper fetch, answer save/sync, submit/finalize, evaluation job, payment init/verify/refund,
   notification send, report/PDF generation, snapshot/proctor processing), pg and redis
   automatic spans (statement text sanitized: NO parameter values; `db.statement` only the
   operation + table or omitted), queue publish (PRODUCER span) and consume (CONSUMER span linked to
   the producer), outbound HTTP to payment/email/SMS/other providers (CLIENT spans with `provider`
   attribute), object storage calls. Span attributes allow-list in `span-attributes.ts`: service,
   environment, operation, route template, method, status, queue name, provider, exam level,
   entity type; NEVER user ids, emails, answers, question text, tokens, card data, snapshots. A span
   attribute sanitizer reuses the OES-115 `LogSanitizer`.
3. **Propagation**: W3C `traceparent`/`tracestate` in and out (CORS allowed headers: add
   `traceparent`, `tracestate`; exposed header optional `traceparent` not needed). Queue messages and
   outbox events store `traceparent` (additive nullable column or inside the existing metadata
   JSON; migration `202612210001_trace_context` only if a column is needed), the consumer extracts
   it and creates a CONSUMER span linked to (or child of) the producer. Pollers/timers start a root
   span per run/job.
4. **Log correlation**: the logger mixin adds `traceId` and `spanId` (when an active span exists;
   never invented) next to `correlationId`/`requestId`. The response gets `X-Trace-Id` only
   when OTel is enabled (exposed via CORS), and the error envelope's existing `correlationId` stays.
   Optionally the span gets attributes `oes.correlation_id` and `oes.request_id` so a trace links to
   logs. The log-shipping config under `ops/logging/` maps `traceId`/`spanId` fields.
5. **Metrics: Prometheus** via `prom-client`, implemented behind `MetricsRecorder` (replace the
   no-op when `METRICS_ENABLED=true`, default true outside tests; no-op otherwise). One registry;
   default labels `service`, `environment`; default Node process metrics (CPU, memory, event loop
   lag, GC, handles). **Names exactly as in the ticket** (they are the contract for dashboards):
   `http_requests_total{method,route,status}`, `http_request_errors_total{method,route,status_class}`,
   `http_request_duration_ms` (histogram, buckets 5..10000 ms; p50/p95/p99 via
   `histogram_quantile`), `http_request_active` (gauge), `http_request_timeouts_total`,
   `exam_start_total{level}`, `exam_submission_total{level,type}` (type MANUAL|TIMEOUT|FORCED),
   `exam_auto_submission_total`, `exam_resume_total`, `exam_answer_save_total{result}`
   (success|failure|duplicate|stale), `exam_answer_sync_total`, `exam_answer_sync_failure_total`,
   `exam_proctor_event_total{type}`, `exam_snapshot_upload_total{result}`,
   `exam_snapshot_processing_total{result}`, latency histograms `exam_paper_fetch_duration_ms`,
   `exam_answer_save_duration_ms`, `exam_answer_sync_duration_ms`, `exam_proctor_event_duration_ms`,
   `exam_snapshot_processing_duration_ms`, `exam_submission_duration_ms`,
   `exam_evaluation_duration_ms`; gauges refreshed on scrape (collect callbacks, cached ≤ 15 s):
   `exam_active_attempts{level}` and `exam_active_students` computed from server state
   (`exam_attempts` IN_PROGRESS and not expired; levels `LEVEL_1|LEVEL_2|LEVEL_3`; NO per-exam or
   per-attempt label), `exam_sessions_interrupted_total`, `exam_network_disconnect_total`;
   queue (`queue_depth{queue,state}`, `queue_oldest_message_age_seconds{queue}`,
   `queue_published_total`, `queue_consumed_total`, `queue_processing_duration_ms`,
   `queue_retry_total`, `queue_failed_total`, `queue_dead_letter_depth{queue}`,
   `queue_consumers{queue}`), worker (`worker_jobs_total{worker,result}`,
   `worker_job_duration_ms{worker}`, `worker_jobs_active{worker}`, `worker_health{worker}`),
   database (`db_query_duration_ms{operation}` where operation is select/insert/update/delete/
   other, never SQL text; `db_query_total`, `db_slow_query_total` (threshold `DB_SLOW_QUERY_MS`
   default 500), `db_connections_active`, `db_connections_idle`, `db_pool_wait_time_ms`,
   `db_pool_waiting`, `db_transaction_duration_ms`, `db_lock_wait_total`, `db_deadlock_total`
   (from pg error codes 55P03/40P01 counted in the error path)), cache (`cache_hits_total`,
   `cache_misses_total`, `cache_operation_duration_ms`, `cache_errors_total`,
   `redis_connected_clients`, `redis_memory_used_bytes`, `redis_evicted_keys_total`,
   `redis_expired_keys_total` from `INFO` on a 30 s refresh, skipped when Redis is off), payment
   (`payment_attempt_total`, `payment_success_total`, `payment_failure_total`,
   `payment_pending_total`, `payment_refund_total`, `payment_gateway_duration_ms{provider}`),
   notifications (`notification_sent_total{channel,result}`), business (`auth_login_total{result}`,
   `registration_total`, `exam_qualification_total{result}`), integration errors
   (`integration_request_total{provider,outcome}`, `integration_request_duration_ms{provider}`).
   Labels are always low-cardinality: route TEMPLATES, status class/code, enums. Never ids.
6. **`GET /metrics`** (root, outside `/api/v1`): Prometheus text format. Protection: required
   `Authorization: Bearer <METRICS_TOKEN>` (≥32 chars; required when `NODE_ENV` is staging or
   production, config-validated) and/or `METRICS_ALLOWED_CIDRS`; no cookie/session auth; never
   CORS-enabled; `Cache-Control: no-store`; 401/403 without details; not listed in the public
   OpenAPI. Rate limited. Business gauges expose aggregates only.
7. **Health**: `/health/live` stays dependency-free; `/health/ready` response gains
   `dependencies: { database, redis, queue }` each `healthy|unhealthy|disabled` (redis `disabled`
   when REDIS_URL unset, queue = relay/consumer lag within threshold or the broker table
   reachable), lightweight (`select 1`-class, ≤ 1 s timeout, cached ≤ 5 s), no connection details.
8. **Frontend telemetry** (no new business API): `src/services/observability/` —
   `frontend-monitoring.ts`, `performance-metrics.ts`, `tracing.ts`. W3C `traceparent` header
   (version 00, random 16-byte trace id + 8-byte span id, sampled flag by `VITE_TRACE_SAMPLE_RATIO`,
   default 0.1; the same trace id is reused for one business operation next to the OES-115
   correlation id) attached by an interceptor on API calls. Collected: navigation timing (initial
   load, TTFB, FCP, LCP when available), route-change duration, API request duration/errors
   (route TEMPLATE derived like the logger), unhandled JS errors/rejections (message class only, no
   stack to the server), exam player init time, question-paper load time, answer-save latency,
   offline-sync duration, submission latency, upload/download durations. Samples are aggregated in
   memory (name, route/operation, status class, count, sum, buckets) and flushed every 30 s or on
   `pagehide` with `sendBeacon` to **`POST /api/v1/client-telemetry`** (new, session optional, rate
   limited 20/min per address, ≤ 16 KB, strict schema, unknown names/labels rejected, labels
   allow-listed: `operation`, `route`, `method`, `status`, `level`), which the server turns into
   `frontend_*` Prometheus counters/histograms (`frontend_page_load_duration_ms`,
   `frontend_route_change_duration_ms`, `frontend_api_request_duration_ms`,
   `frontend_api_error_total`, `frontend_js_error_total`, `frontend_exam_*_duration_ms`). Never
   question content, answers, tokens, payment details, snapshots, user or attempt ids. Failures
   ignored; off in tests and by `VITE_TELEMETRY_ENABLED=false`.
9. **Dashboards and alerts as files** in `ops/observability/`: six Grafana dashboards JSON
   (API Performance, Exam Operations, Queue and Workers, Database and Cache, Infrastructure,
   Business Metrics; variables: environment, service, route, method, status; infrastructure panels
   use standard node/cAdvisor/CloudWatch-exporter metric names documented in the README as
   prerequisites), Prometheus alert rules (5xx rate, p95 latency, timeouts, auth failure spike,
   payment failure rate, submission failures, queue depth/age, DLQ growth, worker failures, DB pool
   saturation, slow queries, Redis hit-rate/availability, restarts, active-session drop), a
   Prometheus scrape config + OTel Collector config (OTLP in → Tempo/Jaeger/APM out, tail sampling
   keeping errors and slow traces), a README (setup, RBAC for dashboards via the platform,
   retention, troubleshooting, trace↔log navigation, metric catalogue). Not applied anywhere.
10. **Overhead evidence**: extend `scripts/logging-load-test.ts` (or a sibling
    `scripts/observability-load-test.ts`) to compare 1,000-concurrent-connection throughput/latency
    with telemetry off vs metrics on vs metrics+tracing (in-memory exporter), write
    `docs/apm-performance.md` with honest numbers and the machine.
11. **Tests**: metric registry names/labels (cardinality guard test: no id-like label values; a
    helper rejects unknown labels), `/metrics` auth (401/403/200, no session path), active-session
    gauge from DB state, queue trace propagation (producer→consumer link), logger traceId/spanId
    mixin, span attribute sanitization, readiness shape, client-telemetry validation and
    privacy, frontend traceparent format/sampling, aggregator flush/limits, interceptor.

## Endpoints
- `GET /metrics` (token protected), `GET /health/live`, `GET /health/ready` (extended).
- `POST /api/v1/client-telemetry` → 202 `{ data: { accepted: n } }`.

## Not built
Vendor-specific APM agents, deploying/applying dashboards, alerts or collectors, host/infra
exporters (node_exporter, cAdvisor, CloudWatch) themselves, replica-lag metrics unless replicas
exist, an in-app dashboard.

## Changes during implementation
(agents append deviations here)

### Frontend wire format for `POST /api/v1/client-telemetry` (written by the frontend agent)
The browser sends aggregates, not samples: `{ "metrics": [ { "name", "labels"?, "count", "sum"?, "buckets"? } ] }`,
at most 50 metrics and 16 KB per request, one request per flush (every 30 s and on `pagehide`).
- `name` is one of: `frontend_page_load_duration_ms`, `frontend_web_vital_ms`,
  `frontend_route_change_duration_ms`, `frontend_api_request_duration_ms`,
  `frontend_exam_operation_duration_ms` (histograms: `count`, `sum` in ms and `buckets`);
  `frontend_api_error_total`, `frontend_js_error_total` (counters: only `count`, which is the increase).
- `buckets` holds 9 non-negative integers: samples per upper bound `[50, 100, 250, 500, 1000, 2500, 5000, 10000]` ms
  (not cumulative) plus one for everything above 10000. `count` = their sum.
- `labels` is an object whose keys are only `operation`, `route`, `method`, `status`, `level`; values match
  `^[A-Za-z0-9_./:*-]+$`, at most 80 chars, never id-like. `route` is a route template (`/student/exam-attempts/:id/questions`);
  `status` is the HTTP status code as a string, `0` for no response. `operation` values: web vitals `ttfb|fcp|lcp`;
  exam operations `player_init|question_load|answer_save|answer_sync|submit`; `upload|download` on `frontend_api_request_duration_ms`;
  `error|unhandledrejection` on `frontend_js_error_total`.
- The server should reject unknown names/label keys (400), apply the rate limit, and add `count`/`sum`/`buckets` to the Prometheus histograms.

### Backend (as built)

- **Tracing without auto-instrumentation.** `@opentelemetry/instrumentation-*` packages need an
  ES-module loader hook that this ESM application does not have, so the spans are created
  explicitly instead: the HTTP server span (`middleware/metrics.middleware.ts`, continues the
  caller's `traceparent`, named `METHOD route-template`), database CLIENT spans per query
  (`database/db-instrumentation.ts`, operation name only, never SQL text or parameters), CLIENT
  spans for every provider call (`integrations/http/http-client.ts`, the payment gateway and the
  email/SMS/WhatsApp/storage/identity/face ports), service spans (`exam.paper.fetch`,
  `exam.answer.save`, `exam.answer.sync`, `exam.resume`, `exam.proctor.event(s)`, `exam.submit`,
  `exam.force-submit`, `exam.start`, `exam.snapshot.process`, `job <name>`, `queue <name> process`).
  There are no separate Express *middleware* or *controller* spans (the request span covers them),
  and Redis commands are measured as `cache_operation_duration_ms` rather than as spans.
- **Dependencies.** `@opentelemetry/api` 1.9 with the SDK 2.7 line (core, resources, sdk-trace-base,
  sdk-trace-node, context-async-hooks), `@opentelemetry/exporter-trace-otlp-http` 0.217, and
  `prom-client`. The newest 2.12/3.x packages disagree on the `api` peer range, so the matching
  2.7.1 line is used.
- **Migration is `202612220001_trace_context`** (not `202612210001`, which another change took). It
  adds `outbox_events.traceparent`/`tracestate` and replaces `queue_outbox_wake()` so job-table
  triggers copy the transaction's `oes.traceparent`/`oes.tracestate`, like the correlation id.
- **Queue trace context.** The envelope gains optional `traceparent`/`tracestate`. The consumer's
  span is a CONSUMER span that is a *child* of the producer's span (one trace across the browser, the
  API, the database, the queue and the worker); a message without a valid context starts a new trace.
- **Metric names are exactly the contract names**, with these label choices: the duration histogram
  uses `status_class` (the counter keeps the exact `status`), `exam_submission_total` has `type`
  only (no `level`: the level is not known where a submission is finalized), `exam_resume_total`
  and the other exam counters have no level either unless listed in the catalog. The existing
  `oes_queue_*`/`oes_cache_*` metrics stay (documented in `docs/message-queue.md` and
  `docs/caching.md`) and feed the contract names through `LEGACY_ALIASES`.
- **Active sessions** come from `exam_attempts` (IN_PROGRESS and not past `expires_at`), refreshed
  on scrape and cached 15 s, by level `LEVEL_<sequence>` (`OTHER` otherwise) and as distinct
  students. `exam_sessions_interrupted_total` counts `SESSION_REPLACED`/`ACTIVE_EXAM_SESSION`/
  `SESSION_ACTIVE_ELSEWHERE` refusals of the resume call.
- **`/metrics`** answers 404 when disabled, 403 outside `METRICS_ALLOWED_CIDRS`, 401 for a wrong or
  missing token; without a token (only outside staging/production) only the local host may read it.
  In staging/production metrics are on only when `METRICS_TOKEN` is set, and `METRICS_ENABLED=true`
  without a token fails at startup (a deployment that never mentions metrics keeps working).
  CORS headers are stripped from the response; it goes through the normal rate limiter.
- **Readiness** keeps its `status` values (`ok`, `degraded`, `unavailable`) and `checks`, and adds
  `dependencies` (`healthy`/`unhealthy`/`disabled`). The `queue` check is now registered for the
  PostgreSQL broker too; the report is cached 5 s in the server (not in tests).
- **Browser wire format.** `POST /client-telemetry` accepts the browser's aggregates
  `{ metrics: [{ name, labels?, count, sum?, buckets? }] }` (the 8 bucket bounds 50 ms to 10 s plus
  an overflow bucket). Counters add `count`; each histogram sample is recorded at the middle of
  its bucket, so bucket counts and percentiles are exact to the bucket and `_sum` is approximate.
  A request creates at most 10,000 observations. The endpoint is public (a page load happens
  before sign-in), rate limited to 20 per minute per address, strict, and ignores everything when
  `CLIENT_TELEMETRY_ENABLED=false` (still `202`).
- **Error spans carry the error class and a short code, never the message** (an error message can
  hold a value, e.g. a duplicate-key detail). The full error is in the logs under the same trace id.
- **Telemetry export failures** are counted in `oes_telemetry_export_failures_total` (from the OTel
  diagnostic channel) and never reach a request.
- **Sampling.** Head sampling in the API (`OTEL_TRACES_SAMPLER_RATIO`); keeping *every* error and
  slow trace needs the Collector's tail sampling (`ops/observability/otel-collector`), with the API
  at ratio 1. Slow requests are flagged with `oes.slow_request` for that policy.
- **Duplicate request log fixed.** `app.ts` registered `requestLoggerMiddleware` twice (a merge
  leftover), so every request logged "API request completed" twice; it is registered once now.
- **Not built:** replica-lag metrics (no replicas), infrastructure exporters themselves, and
  applying dashboards, alerts or collectors anywhere.
