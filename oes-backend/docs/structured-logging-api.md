# Centralized structured logging with correlation IDs

Contract for backend AND frontend. Extends [observability.md](observability.md). Reuse what exists
(pino logger `src/observability/logger.ts`, `request-context.ts` AsyncLocalStorage, `X-Request-Id`
middleware, redaction paths, audit service, the queue module) instead of creating parallel code.

## Decisions (confirm with the business)

1. **Two IDs.** `correlationId` identifies a business operation (the browser keeps one across
   related calls and the queue/worker reuse it); `requestId` is new for every HTTP request.
   Header `X-Correlation-ID` (in, validated, echoed out); `X-Request-Id` keeps meaning the per-request
   id (an incoming value is still accepted if log-safe, else generated). Format: `cor_<26-char
lowercase alphanumeric/ULID-like>` and `req_<same>`; an incoming correlation id is accepted if it
   matches `^[A-Za-z0-9._:-]{8,64}$` (a UUID also passes), else a new `cor_` id is generated. Both
   headers are added to CORS allowed AND exposed headers. Error envelopes gain
   `error.correlationId` (and `requestId`) next to `code/message/details` (additive).
2. **Log shape** (JSON, one line): `timestamp` (ISO), `level` (`DEBUG|INFO|WARN|ERROR|FATAL`
   upper case in the output), `service`, `environment`, `message`, `correlationId` (mandatory: when
   no request context exists, e.g. a timer, a fresh `cor_` id is minted per operation), plus the
   optional fields of the ticket (`requestId, userId, role, attemptId, method, route, statusCode,
durationMs, examId, examCycleId, questionId, queueName, messageId, jobId, retryCount, errorCode,
errorType, provider, operation`). `route` is the Express route TEMPLATE
   (`/api/v1/student/exam-attempts/:attemptId/...`), never the raw URL; no query strings, no bodies.
   Map pino's `time/level/env` to these names with formatters so existing log lines stay valid.
3. **Sanitizer** `LogSanitizer` (backend `src/observability/log-sanitizer.ts`, frontend
   `src/services/logger/log-sanitizer.ts`; same key list, pure functions, unit tested): masks by key
   name (case/underscore/dash-insensitive: password, confirmPassword, otp, accessToken,
   refreshToken, token, authorization, cookie, set-cookie, apiKey, clientSecret, secret,
   cardNumber, cvv, pan, bankAccountNumber, upi, webhook secrets, signature, session id,
   fingerprint is allowed) to `[REDACTED]`; handles nested objects, arrays, cycles (depth limit 8),
   Error objects (message sanitized, stack kept server-side only, never in frontend payloads), and
   scans STRING values for patterns (JWT `eyJ…`, `Bearer …`, 13–19 digit card-like numbers passing
   Luhn, emails→ `a***@domain`, 6-digit OTP only when under an otp-like key, query-string params
   `token|code|signature|key=`). The sanitizer is applied centrally in the logger's `formatters`/
   `hooks` (not by call sites) and also to exception messages.
4. **Never blocking.** Logging calls never throw or await: wrap sink errors, use pino's async
   destination for stdout; shipping to the platform is by the platform agent from stdout JSON
   (CloudWatch/Loki/ELK/OpenSearch) — do NOT add a vendor SDK. Ship a log-shipping configuration
   pack under `ops/logging/` (Fluent Bit config for stdout → OpenSearch/Loki/CloudWatch, picked by
   env), index template/field mapping, retention policy doc, sample dashboards and alert rules
   (5xx rate, p95 latency, auth failures, submission failures, evaluation failures, queue failures,
   DLQ growth, proctoring, payment, notification, upload failures) as files (OpenSearch/Grafana JSON
   or Loki/Prometheus rule YAML). They are deliverables, not applied anywhere.
5. **Queue/worker propagation.** The queue publisher and the outbox store `correlationId` and
   `requestId` in the message envelope (additive, nullable; migration only if the table needs a
   column), consumers/workers open a request-context with the message's correlation id, and log
   `message received / processing started / completed (durationMs) / failed / retry (retryCount) /
moved to dead letter` with `queueName, messageId, jobId, retryCount`. A `workerLogger(queue,
message)` helper builds the child logger. The pollers/timers (timeout worker, evaluation worker,
   sweeps) each mint one correlation id per run/job.
6. **Events to log (backend)**: auth (login success/failure, logout, token/session validation
   failure, lockout, CAPTCHA failure, 401, 403 and permission denials, password change), exam lifecycle
   (eligibility checked, start, paper fetched, answer saved, sync completed, marked for review,
   network disconnect/reconnect, proctor event, snapshot uploaded, resume, submit, auto-submit,
   evaluation queued/completed, result published), payments, notifications, uploads. Each with
   `operation` (e.g. `exam.start`) and ids; PII minimized (user ids only: no names, emails, phones,
   answers). Add them at the service layer using the contextual logger from the request context
   (`getLogger()`), not by editing every handler by hand where an existing audit/event hook already
   fires.
7. **Log level**: `LOG_LEVEL` (default `info`; accept both cases; add `DEBUG|INFO|WARN|ERROR|FATAL`
   aliases). Runtime changes: `PUT /api/v1/admin/system/log-level` `{ level, expiresInMinutes? }`
   (permission `logging:manage`, portal admin only, audited, environment-local, temporary DEBUG
   expires automatically, max 60 min; in production only down to `info` or up to `debug` with
   expiry), `GET` returns `{ level, defaultLevel, expiresAt }`.
8. **Audit separation**: audit stays in the audit service (`channel=audit`); the new logger never
   writes audit records and audit never depends on the log sink.
9. **Access control**: log access is a platform/RBAC matter (documented in `ops/logging/README.md`);
   the app exposes no log-reading API.
10. **Frontend**: `src/services/logger/{logger,log-types,log-sanitizer}.ts`, methods
    `debug/info/warn/error`, structured entries (timestamp, level, service `oes-frontend`,
    environment, message, correlationId, userId/role, attemptId, errorCode, sanitized details).
    Entries go to the console in development and, in other environments, are batched and sent with
    `navigator.sendBeacon`/fetch to `POST /api/v1/client-logs` (new, session optional, rate limited
    30/min per address, body ≤ 16 KB, ≤ 20 entries, levels warn/error only unless `debug` is on,
    server re-sanitizes and re-logs them with `service: oes-frontend`, `source: browser`; failures
    ignored). The HTTP client interceptor attaches `X-Correlation-ID` per **business operation**:
    a small `correlation-scope` helper (`withCorrelation(operationName, fn)` / `startOperation`)
    keeps one id for the exam attempt (start→submit), one per login flow, one per payment, per
    answer-sync batch; calls outside a scope get a fresh id per user action. The id returned in the
    response header/`error.correlationId` is stored for the operation and shown to the user in error
    messages ("Reference: cor_…"). Events to log as in the ticket section 4.3 (login ok/fail,
    logout, session errors, exam start/resume/submit/confirmation, question load failure, answer
    sync failure, network disconnect/reconnect, API failure, system-check failure, upload failure,
    payment failure, proctoring init and snapshot upload failure). Replace stray `console.*` with the
    logger; add an ESLint `no-console` rule (allow in the logger itself).
11. **Performance evidence**: a script `scripts/logging-load-test.ts` (autocannon-style with plain
    Node or the existing load script pattern) comparing request latency with logging at INFO vs
    silent for a 1,000 concurrent-requests burst, plus a test that a throwing sink doesn't fail a
    request. Results written to `docs/structured-logging-performance.md` (measured on a throwaway
    local setup; state the machine and honest numbers).

## Endpoints

- `POST /api/v1/client-logs` → 202 `{ data: { accepted: n } }` (strict schema; unknown fields 400;
  entries `{ timestamp, level, message, correlationId?, operation?, errorCode?, attemptId?,
route?, details? }`).
- `GET|PUT /api/v1/admin/system/log-level` as in decision 7.

## Not built

Vendor SDK shippers, in-app log viewer, applying dashboards/alerts to a real platform.

## Changes during implementation

- **Backend scope.** The browser logger (frontend) is built by the frontend agent against this contract;
  everything below is the backend.
- **Ids.** `X-Correlation-ID` and `X-Request-Id` are both accepted when they match
  `^[A-Za-z0-9._:-]{8,64}# Centralized structured logging with correlation IDs

Contract for backend AND frontend. Extends [observability.md](observability.md). Reuse what exists
(pino logger `src/observability/logger.ts`, `request-context.ts` AsyncLocalStorage, `X-Request-Id`
middleware, redaction paths, audit service, the queue module) instead of creating parallel code.

## Decisions (confirm with the business)

1. **Two IDs.** `correlationId` identifies a business operation (the browser keeps one across
   related calls and the queue/worker reuse it); `requestId` is new for every HTTP request.
   Header `X-Correlation-ID` (in, validated, echoed out); `X-Request-Id` keeps meaning the per-request
   id (an incoming value is still accepted if log-safe, else generated). Format: `cor_<26-char
lowercase alphanumeric/ULID-like>` and `req_<same>`; an incoming correlation id is accepted if it
   matches `^[A-Za-z0-9._:-]{8,64}$` (a UUID also passes), else a new `cor_` id is generated. Both
   headers are added to CORS allowed AND exposed headers. Error envelopes gain
   `error.correlationId` (and `requestId`) next to `code/message/details` (additive).
2. **Log shape** (JSON, one line): `timestamp` (ISO), `level` (`DEBUG|INFO|WARN|ERROR|FATAL`
   upper case in the output), `service`, `environment`, `message`, `correlationId` (mandatory: when
   no request context exists, e.g. a timer, a fresh `cor_` id is minted per operation), plus the
   optional fields of the ticket (`requestId, userId, role, attemptId, method, route, statusCode,
durationMs, examId, examCycleId, questionId, queueName, messageId, jobId, retryCount, errorCode,
errorType, provider, operation`). `route` is the Express route TEMPLATE
   (`/api/v1/student/exam-attempts/:attemptId/...`), never the raw URL; no query strings, no bodies.
   Map pino's `time/level/env` to these names with formatters so existing log lines stay valid.
3. **Sanitizer** `LogSanitizer` (backend `src/observability/log-sanitizer.ts`, frontend
   `src/services/logger/log-sanitizer.ts`; same key list, pure functions, unit tested): masks by key
   name (case/underscore/dash-insensitive: password, confirmPassword, otp, accessToken,
   refreshToken, token, authorization, cookie, set-cookie, apiKey, clientSecret, secret,
   cardNumber, cvv, pan, bankAccountNumber, upi, webhook secrets, signature, session id,
   fingerprint is allowed) to `[REDACTED]`; handles nested objects, arrays, cycles (depth limit 8),
   Error objects (message sanitized, stack kept server-side only, never in frontend payloads), and
   scans STRING values for patterns (JWT `eyJ…`, `Bearer …`, 13–19 digit card-like numbers passing
   Luhn, emails→ `a***@domain`, 6-digit OTP only when under an otp-like key, query-string params
   `token|code|signature|key=`). The sanitizer is applied centrally in the logger's `formatters`/
   `hooks` (not by call sites) and also to exception messages.
4. **Never blocking.** Logging calls never throw or await: wrap sink errors, use pino's async
   destination for stdout; shipping to the platform is by the platform agent from stdout JSON
   (CloudWatch/Loki/ELK/OpenSearch) — do NOT add a vendor SDK. Ship a log-shipping configuration
   pack under `ops/logging/` (Fluent Bit config for stdout → OpenSearch/Loki/CloudWatch, picked by
   env), index template/field mapping, retention policy doc, sample dashboards and alert rules
   (5xx rate, p95 latency, auth failures, submission failures, evaluation failures, queue failures,
   DLQ growth, proctoring, payment, notification, upload failures) as files (OpenSearch/Grafana JSON
   or Loki/Prometheus rule YAML). They are deliverables, not applied anywhere.
5. **Queue/worker propagation.** The queue publisher and the outbox store `correlationId` and
   `requestId` in the message envelope (additive, nullable; migration only if the table needs a
   column), consumers/workers open a request-context with the message's correlation id, and log
   `message received / processing started / completed (durationMs) / failed / retry (retryCount) /
moved to dead letter` with `queueName, messageId, jobId, retryCount`. A `workerLogger(queue,
message)` helper builds the child logger. The pollers/timers (timeout worker, evaluation worker,
   sweeps) each mint one correlation id per run/job.
6. **Events to log (backend)**: auth (login success/failure, logout, token/session validation
   failure, lockout, CAPTCHA failure, 401, 403 and permission denials, password change), exam lifecycle
   (eligibility checked, start, paper fetched, answer saved, sync completed, marked for review,
   network disconnect/reconnect, proctor event, snapshot uploaded, resume, submit, auto-submit,
   evaluation queued/completed, result published), payments, notifications, uploads. Each with
   `operation` (e.g. `exam.start`) and ids; PII minimized (user ids only: no names, emails, phones,
   answers). Add them at the service layer using the contextual logger from the request context
   (`getLogger()`), not by editing every handler by hand where an existing audit/event hook already
   fires.
7. **Log level**: `LOG_LEVEL` (default `info`; accept both cases; add `DEBUG|INFO|WARN|ERROR|FATAL`
   aliases). Runtime changes: `PUT /api/v1/admin/system/log-level` `{ level, expiresInMinutes? }`
   (permission `logging:manage`, portal admin only, audited, environment-local, temporary DEBUG
   expires automatically, max 60 min; in production only down to `info` or up to `debug` with
   expiry), `GET` returns `{ level, defaultLevel, expiresAt }`.
8. **Audit separation**: audit stays in the audit service (`channel=audit`); the new logger never
   writes audit records and audit never depends on the log sink.
9. **Access control**: log access is a platform/RBAC matter (documented in `ops/logging/README.md`);
   the app exposes no log-reading API.
10. **Frontend**: `src/services/logger/{logger,log-types,log-sanitizer}.ts`, methods
    `debug/info/warn/error`, structured entries (timestamp, level, service `oes-frontend`,
    environment, message, correlationId, userId/role, attemptId, errorCode, sanitized details).
    Entries go to the console in development and, in other environments, are batched and sent with
    `navigator.sendBeacon`/fetch to `POST /api/v1/client-logs` (new, session optional, rate limited
    30/min per address, body ≤ 16 KB, ≤ 20 entries, levels warn/error only unless `debug` is on,
    server re-sanitizes and re-logs them with `service: oes-frontend`, `source: browser`; failures
    ignored). The HTTP client interceptor attaches `X-Correlation-ID` per **business operation**:
    a small `correlation-scope` helper (`withCorrelation(operationName, fn)` / `startOperation`)
    keeps one id for the exam attempt (start→submit), one per login flow, one per payment, per
    answer-sync batch; calls outside a scope get a fresh id per user action. The id returned in the
    response header/`error.correlationId` is stored for the operation and shown to the user in error
    messages ("Reference: cor_…"). Events to log as in the ticket section 4.3 (login ok/fail,
    logout, session errors, exam start/resume/submit/confirmation, question load failure, answer
    sync failure, network disconnect/reconnect, API failure, system-check failure, upload failure,
    payment failure, proctoring init and snapshot upload failure). Replace stray `console.*` with the
    logger; add an ESLint `no-console` rule (allow in the logger itself).
11. **Performance evidence**: a script `scripts/logging-load-test.ts` (autocannon-style with plain
    Node or the existing load script pattern) comparing request latency with logging at INFO vs
    silent for a 1,000 concurrent-requests burst, plus a test that a throwing sink doesn't fail a
    request. Results written to `docs/structured-logging-performance.md` (measured on a throwaway
    local setup; state the machine and honest numbers).

## Endpoints

- `POST /api/v1/client-logs` → 202 `{ data: { accepted: n } }` (strict schema; unknown fields 400;
  entries `{ timestamp, level, message, correlationId?, operation?, errorCode?, attemptId?,
route?, details? }`).
- `GET|PUT /api/v1/admin/system/log-level` as in decision 7.

## Not built

Vendor SDK shippers, in-app log viewer, applying dashboards/alerts to a real platform.

## Changes during implementation

; generated ids are `cor_` / `req_` + 26 lowercase base32 characters (a 10
character millisecond timestamp, so ids sort by time, then 16 random characters). `X-Request-Id`
used to be the correlation id: it is now the per-request id, and existing clients that only send
`X-Request-Id` get a new correlation id. Error bodies carry `correlationId` (unchanged name, now the
operation id) and the new optional `requestId`. CORS allows and exposes both headers.

- **Log fields.** The message key is `message` (pino's `msg` is not written), `timestamp` and
  `environment` replace `time` and `env`, `level` is upper case. `correlationId` is on every line: lines
  written outside any operation (startup, shutdown) carry one id per process.
- **pino `redact` removed.** Its wildcard paths cost about 12 µs per line; the central sanitizer masks the
  same keys at any depth. `LOG_REDACT_PATHS` stays as documentation of the minimum key list.
- **Sanitizer.** Class instances (sockets, responses) are left to the serializers; the key `fingerprint` is
  allowed as the contract says; `snapshot`, `image`, `photo` keys are masked (proctoring images never
  reach a log). Card numbers are masked only when they pass the Luhn check, so about 1 in 10 random
  13-19 digit numbers inside a string is masked by mistake (a safe error).
- **Operation names** for the main routes come from `observability/operations.ts` (matched on method and
  the end of the route template) and appear as `operation` on the `API request completed` line; service
  events use `logEvent()`. Not every contract event has its own line: _answer saved_, _question marked for
  review_, _paper fetched_, _eligibility checked_, _network disconnect/reconnect_ and _proctor event
  received_ are the request line with the matching `operation` (`exam.answer.save`, `exam.question.review`,
  `exam.paper.fetch`, `exam.eligibility.check`, `exam.proctor-event.receive`, ...), which already has the
  attempt id, user, status and duration. Submit, auto-submit, force-submit, evaluation queued/started/
  completed/failed, login success/failure/lock-out, invalid session and authorization denials have their own
  event lines. _Proctor snapshot uploaded_ and _result published_ have no separate line (there is no
  snapshot upload endpoint; publication is the `result.publish` request line).
- **Correlation through the database.** Instead of a correlation column on every job table, every
  transaction opened inside an operation first runs `set_config('oes.correlation_id' / 'oes.request_id', ...)`
  (`database/transaction-correlation.ts`, installed once on Kysely's `TransactionBuilder.execute`), and the
  wake trigger `queue_outbox_wake()` copies it into the outbox event (migration 202612200001, also adds
  `outbox_events.request_id`). The worker therefore continues the operation with no change to the code that
  creates a job. Jobs created outside any operation have no correlation id (the worker mints one).
- **Queue envelope.** `requestId` is an optional envelope field; `buildEnvelope` defaults the correlation id
  to the current operation's, then to the message id as before.
- **Workers.** Every queue consumer message runs as one operation (`service: <queue>-worker`, `queueName`,
  `messageId`, `retryCount`); every poller run mints its own correlation id (`service: <job>-worker`); the
  outbox relay logs under the correlation id of the event it publishes. The evaluation worker adds
  `attemptId`, `examId`, `jobId` and `retryCount` per job.
- **Log level endpoint.** Every change is temporary, including a change to `warn` or `error`: 1 to 60
  minutes (default 15), then it reverts to `LOG_LEVEL`. `trace` is not allowed at runtime. Changing back
  to the configured level clears the timer. The change is per instance (in memory), not persisted, so with
  several instances call each one.
- **client-logs.** `info` and `debug` entries are accepted (validated) but written only when the server
  level allows them; `details` values are scalars (≤ 500 characters). The browser's own correlation id
  is used when valid, otherwise the request's.
- **Dashboards and alerts** are files under `ops/logging/`; none is applied to a platform. The alert
  rules are the proposed thresholds of `docs/observability.md`.
- **Performance.** `npm run logging:load-test` and `docs/structured-logging-performance.md`. The measurement
  is of the application's own middleware and logger (no database, a named pipe instead of loopback TCP
  on Windows); it is not a test of a log platform.
- **Not done.** Log shipping, search, dashboards, alerts and retention are configuration files that were
  not applied or tested against a real OpenSearch, Loki or CloudWatch.
