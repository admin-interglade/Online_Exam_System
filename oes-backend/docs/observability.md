# Observability: logs, audit, health, metrics, alerting

## Application logs

Full specification: [structured-logging-api.md](structured-logging-api.md). Shipping, dashboards, alerts,
retention and access: [ops/logging/README.md](../ops/logging/README.md).

- pino, one JSON object per line to stdout (12-factor), written asynchronously: a slow or failing sink
  never delays or fails a request. The shipper (Fluent Bit config in `ops/logging/`) forwards stdout to
  the approved platform (OpenSearch/ELK, Loki or CloudWatch). `LOG_PRETTY` is local-only and rejected
  in deployed envs.
- Every line: `timestamp` (ISO-8601 UTC), `level` (`DEBUG|INFO|WARN|ERROR|FATAL`), `service`,
  `environment`, `version`, `message` and **`correlationId`**. When known: `requestId`, `userId`,
  `role`, `attemptId`, `examId`, `questionId`, `queueName`, `messageId`, `jobId`, `retryCount`,
  `operation`, `method`, `route`, `statusCode`, `durationMs`, `errorCode`, `errorType`, `provider`.
  The ids come from the operation's async context (`observability/request-context.ts`), not from call sites.
- **Correlation vs request id.** `X-Correlation-ID` (`cor_<ulid>`) identifies a business operation: the
  browser keeps one across the calls of an exam attempt, a login or a payment, and the queue message and
  the worker reuse it. `X-Request-Id` (`req_<ulid>`) is new for each HTTP request. Both are echoed on
  every response (exposed to the browser through CORS) and error bodies carry `correlationId` and
  `requestId`. Search the platform for the correlation id to see browser, API, queue and worker together.
- Request line: one `API request completed` per request (route **template**, never the raw URL, no query
  string, no bodies), plus `operation` for the important routes (`observability/operations.ts`).
  4xx are `INFO` `request rejected` with the error code; 5xx are `ERROR` `request failed` with the full
  error and cause chain (the stack stays in the logs, never in the response).
- Service events use `logEvent(operation, message, fields, level)`: login succeeded/failed/locked, session
  invalid, authorization denied, exam submitted/auto-submitted/force-submitted, evaluation queued/started/
  completed/failed, payment and notification failures. Pass ids only: no names, e-mail addresses or answers.
- Queue and workers: the envelope and the outbox carry `correlationId` and `requestId`; the consumer opens
  an operation with them and logs `message received`, `processing started`, `processing completed`
  (`durationMs`), retries (`retryCount`) and dead-lettering. Pollers and timers mint one correlation id per run.
  The job-table wake trigger copies the id of the transaction (set by `database/transaction-correlation.ts`).
- Sanitizer: every line passes `LogSanitizer` (`observability/log-sanitizer.ts`): keys that name a secret
  (passwords, OTPs, tokens, cookies, authorization, API keys, card, bank and UPI data) are masked at any
  depth, and strings are scanned for JWTs, bearer tokens, query-string secrets, card numbers (Luhn) and e-mail
  addresses; errors are sanitized with their cause chain. Never log request/response bodies.
- Browser logs: `POST /api/v1/client-logs` (warn/error from the React logger, rate limited, sanitized again,
  written with `service: oes-frontend`, `source: browser`).
- Runtime level: `LOG_LEVEL` (default `info`). `GET|PUT /api/v1/admin/system/log-level` (permission
  `logging:manage`, Portal Admin) changes it for one instance for at most 60 minutes; every change is audited.
- Levels: `error` = our fault (5xx, failed jobs), `warn` = degraded/suspicious (security rejections, slow
  queries, retries), `info` = lifecycle and request summaries, `debug` = temporary diagnosis only.
- Performance: about 5 microseconds per line to a null sink and 7 to an asynchronous file, one run of 20,000
  requests at 1,000 concurrent connections shows no measurable difference between INFO and silent
  ([structured-logging-performance.md](structured-logging-performance.md)).
- Retention (proposed): 30 days hot, 90 days archived, deleted after 120 days; the full policy for every
  category (security, audit, payments, exam events, queues) and the platform settings are in
  [log-retention.md](log-retention.md). Access is limited to engineering/ops roles through the platform's own RBAC.
- Application logs are not audit records: audit lives in `audit_events` and never depends on the log platform.

## Audit trail

- `app.deps.audit.record({ action, outcome, resource, metadata })` fills in actor, session,
  tenant, IP, user agent, correlation ID and timestamp from the request context.
- Schema: `observability/audit/audit-event.ts` (`id, occurredAt, action, outcome, actor,
tenant, resource, correlationId, metadata, integrity`).
- What to audit (**Module rule**): authentication events, permission/role changes,
  create/update/delete of exam content, exam lifecycle transitions, result changes and
  publication, data exports, payment state changes, configuration changes, and access denials
  on sensitive resources.
- Integrity: each event carries a SHA-256 hash chained to the previous event of the instance.
  The foundation sink writes to the `audit` log channel. **Required before go-live:** route
  `channel=audit` to append-only, write-once storage (e.g. S3 Object Lock / immutable log
  bucket) or a DB `audit_events` table with UPDATE/DELETE revoked from the app role.
- Access: audit data is readable only by designated auditors/administrators, and reading it is itself audited.
- Retention (proposed): ≥ 7 years for exam/result events, subject to legal confirmation ([log-retention.md](log-retention.md)). The
  retention job can never reach `audit_events`: it is append-only and not on the job's allow-list.
- Failure policy: `record()` throws if the sink fails. Security-critical actions must fail closed.

## Health checks

| Endpoint            | Checks                                                     | Used by                            |
| ------------------- | ---------------------------------------------------------- | ---------------------------------- |
| `GET /health/live`  | process responsive (no dependencies)                       | liveness probe: restart on failure |
| `GET /health/ready` | registered checks (`database` critical; `redis`, `queue` not), not shutting down | readiness probe / LB target health |

Readiness returns `200 ok|degraded` or `503 unavailable` with per-check pass/fail and duration and a
`dependencies` map (`database`, `redis`, `queue`: `healthy`, `unhealthy` or `disabled`), never error
details or connection strings. The report is cached for 5 s, so probes and scrapers do not run every
check on every call; shutting down is answered at once. On SIGTERM, readiness flips to 503 (`preClose`), in-flight requests
drain, then the DB pool closes. Register new dependencies with `health.register({ name, critical, check })`.

A process the orchestrator cannot reach on the API port (a worker-only deployment) sets `WORKER_HEALTH_PORT`:
it then answers exactly `GET /health/live` and `GET /health/ready` on that port, with the same body and the
same 200/503 as above, from the same registry (so a draining or broken process leaves the pool), and
nothing else. `0` (the default) turns it off. The React app never calls these endpoints to decide where
traffic goes: that is the load balancer's job. No health dashboard API exists; the operations
readiness screen (docs/alerting-operations-api.md) is the operators' view.

## Support lookup (docs/admin-support-api.md)

`GET /api/v1/admin/support/students/:studentId/attempts` and `GET .../attempts/:attemptId/timeline`
(permission `support:read`) let support staff investigate an exam attempt from the structured data the
platform already records: sign-ins and sessions, the attempt, saved answers (number and version only),
proctoring events and snapshot status, submission, evaluation and result publication. The timeline is one
`union all` query paged in SQL, never the full history. Every lookup is audited
(`support.student-attempts.viewed`, `support.attempt-timeline.viewed`, `.refused`). Events carry the
correlation and request ids, so an engineer moves on to the trace and the logs from the same id.

## Metrics, traces and dashboards (docs/apm-tracing-metrics-api.md)

* **Metrics**: Prometheus (prom-client) behind the `MetricsRecorder` interface, scraped at
  `GET /metrics` with `Authorization: Bearer <METRICS_TOKEN>` (required in staging/production;
  optional `METRICS_ALLOWED_CIDRS`; never CORS-enabled, never session-authenticated). Names are
  the contract names (`http_requests_total`, `http_request_duration_ms`, `exam_*`, `queue_*`,
  `worker_*`, `db_*`, `cache_*`, `payment_*`, `notification_*`, `frontend_*`), labels are
  route templates, methods, status codes and enums only; the recorder drops undeclared labels and
  id-like values. The older `oes_queue_*`/`oes_cache_*` names stay and feed the contract names.
  Active exam sessions are computed from `exam_attempts` at scrape time (cached 15 s), never from
  heartbeats.
* **Traces**: OpenTelemetry (`OTEL_ENABLED`, off by default; SDK loaded first by `src/telemetry.ts`),
  W3C `traceparent` in and out, a server span per request named by the route template, database,
  provider and queue spans, trace context through the outbox and the broker so a worker continues
  the request's trace. `traceId`/`spanId` are on every log line inside a span; `X-Trace-Id` is
  returned when tracing is on. Span attributes are allow-listed; error spans never carry messages.
* **Browser**: aggregated timings at `POST /api/v1/client-telemetry` become `frontend_*` metrics.
* **Dashboards, alerts, Collector, scrape config and troubleshooting**: `ops/observability/`
  (see its README). Overhead measurements: `docs/apm-performance.md`
  (`npm run observability:load-test`).

## Alerting, on-call and incident response (docs/alerting-operations-api.md)

Production alerting is configured in `ops/alerting/` (Prometheus rules, Alertmanager routing, blackbox probes,
promtool tests) and recorded by the application (alerts, incidents, maintenance windows, exam windows,
readiness checks) under `/api/v1/admin/operations`.

- **Severity** P0 to P3; P0/P1 page through PagerDuty with acknowledgement and escalation timers that live in the
  PagerDuty escalation policy (docs/operations/on-call.md). P2 goes to Slack and a team mailbox, P3 to a Slack notice.
- **Thresholds are data**: `ops_alert_profiles` (admin API) is exported as `oes_alert_threshold`; rules compare with
  `oes:alert_threshold:effective`, which switches to the stricter exam values while an exam window is on.
- **Exam windows** follow the published exams (prepare, run, grace period); exam-related alerts rise one severity
  and the Exam operations dashboard is the primary view. Readiness checks run when preparation starts.
- **Grouping, deduplication, inhibition, maintenance**: one notification per alert name and service; the database,
  Redis, API, payment-gateway and host outages inhibit their symptoms; maintenance windows suppress expected alerts
  except security and critical availability alerts.
- **Webhook**: Alertmanager posts to `POST /api/v1/operations/alertmanager-webhook` (bearer `ALERT_WEBHOOK_TOKEN`, idempotent
  by fingerprint, allow-listed and sanitized); P0/P1 alerts open or join an incident (`OPS_AUTO_INCIDENTS`).
- **Runbooks** in `docs/runbooks/`, the alert catalog, on-call process, exam-window checklist and incident response
  in `docs/operations/`. Load and reliability evidence: docs/alerting-validation.md.
- Alerting never sits on an exam request: the webhook, the dashboard and the readiness checks are separate endpoints,
  and a failure there affects only the alert record.

## Alerting (earlier proposed thresholds, superseded by the catalog above)

| Alert               | Condition                                                   | Severity                   |
| ------------------- | ----------------------------------------------------------- | -------------------------- |
| Instance not ready  | readiness failing > 2 min                                   | page                       |
| Error rate          | 5xx > 2% of requests over 5 min                             | page                       |
| Latency             | p95 > 1 s over 10 min (API), tighten for exam-taking routes | ticket → page during exams |
| DB pool saturation  | waiting clients > 0 for 5 min                               | ticket                     |
| Slow queries        | > 20 `slow query` warnings / 5 min                          | ticket                     |
| Provider failures   | integration error rate > 10% / 5 min                        | ticket                     |
| Audit write failure | any                                                         | page                       |
| Security spikes     | `ORIGIN_NOT_ALLOWED` / `RATE_LIMITED` / 401 bursts          | ticket                     |
| Certificates        | TLS cert expiry < 21 days                                   | ticket                     |

## Error tracking (docs/error-tracking-api.md)

* **Platform**: Sentry (`@sentry/node`), errors only; OpenTelemetry stays the tracer. Off without
  `SENTRY_DSN`, always off in tests, and a failure to initialize never stops the application.
* **Pipeline**: request -> correlation and trace context -> handler -> central error middleware ->
  structured log line (ERROR for 5xx, with `sentryEventId`) -> error tracker (5xx and unexpected
  errors only) -> safe response `{ error: { code, message, correlationId, requestId } }`. The
  response never carries a stack or an internal message. Ordinary 4xx (validation, 401, 404, 409,
  429) are logged and counted, not reported; access denials and lockouts are a throttled warning.
* **Where it reports**: the Express error middleware, the process `uncaughtException` /
  `unhandledRejection` handlers (fatal, flushed), the queue consumer (final failure and dead letter;
  retries are breadcrumbs) and the polled jobs, outbound provider and payment gateway calls (at the
  call, so a failure that is caught and only logged is still seen).
* **One report per error**: a reported error is marked, so each layer that catches it can call the
  tracker without a duplicate. The tracker also rate limits itself (30 events a minute per process,
  10 per issue) and counts drops in `error_tracking_dropped_total{reason}`.
* **Context**: `correlation_id`, `request_id`, `trace_id`, `span_id`, user id and role, safe exam
  and queue context, route template, component and priority P0 to P3. Never answers, question
  content, bodies, tokens, snapshots or personal data (sanitizer in `src/error-tracking/`, last-line
  secret scan drops an event instead of sending it).
* **Grouping**: error class + code + operation (or route template) + component, never ids.
* **Releases and operations**: `.github/actions/release-id`, the deploy workflow's release steps,
  `scripts/verify-error-tracking.mjs`, dashboards, alert rules, ownership rules and the issue
  workflow in `ops/error-tracking/README.md`. Overhead: `docs/error-tracking-performance.md`.
