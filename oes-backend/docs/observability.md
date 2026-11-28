# Observability: logs, audit, health, metrics, alerting

## Application logs

- pino, JSON to stdout (12-factor). The platform ships them to the log store (CloudWatch,
  Loki, ELK...). `LOG_PRETTY` is local-only and rejected in deployed envs.
- Every line: `time` (ISO-8601 UTC), `level`, `service`, `env`, `version`, and `correlationId`
  inside requests. Request lines: method, path (no query string), IP, user agent, status, `responseTime`.
- Levels: `error` = our fault (5xx, failed jobs), `warn` = degraded/suspicious (security
  rejections, slow queries, provider retries), `info` = lifecycle and request summaries,
  `debug`/`trace` = local only.
- 4xx are logged at `info` with the error code; 5xx at `error` with the full error and cause chain.
- Redaction: `LOG_REDACT_PATHS` (auth headers, cookies, passwords, tokens, OTPs, card data).
  Never log request/response bodies.
- Retention (proposed): 30 days hot, 90 days archived. Access is limited to engineering/ops roles.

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
