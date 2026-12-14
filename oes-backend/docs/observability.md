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
- Retention (proposed): 30 days hot, 90 days archived. Access is limited to engineering/ops roles through the
  platform's own RBAC.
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
- Retention (proposed): ≥ 7 years for exam/result events, subject to legal confirmation.
- Failure policy: `record()` throws if the sink fails. Security-critical actions must fail closed.

## Health checks

| Endpoint            | Checks                                                     | Used by                            |
| ------------------- | ---------------------------------------------------------- | ---------------------------------- |
| `GET /health/live`  | process responsive (no dependencies)                       | liveness probe: restart on failure |
| `GET /health/ready` | registered checks (`database` critical), not shutting down | readiness probe / LB target health |

Readiness returns `200 ok|degraded` or `503 unavailable` with per-check pass/fail and duration,
never error details. On SIGTERM, readiness flips to 503 (`preClose`), in-flight requests
drain, then the DB pool closes. Register new dependencies with `health.register({ name, critical, check })`.

## Metrics (convention, backend to be approved)

`MetricsRecorder` interface (no-op today). Until a backend is chosen, derive RED metrics from
the request logs. Names: `oes_<area>_<measure>_<unit>` with low-cardinality labels (route
template, method, status class, provider), never user IDs or raw URLs. Minimum set:
`oes_http_requests_total`, `oes_http_request_duration_seconds`, `oes_db_pool_{total,idle,waiting}`,
`oes_db_query_duration_seconds`, `oes_integration_requests_total{provider,outcome}`,
`oes_audit_write_failures_total`. Recommended: OpenTelemetry (traces + metrics), with
`correlationId` as the trace attribute.

## Alerting (proposed thresholds)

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
