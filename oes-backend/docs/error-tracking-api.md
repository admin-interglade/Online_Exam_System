# Frontend and backend error tracking (Sentry)

Contract for backend AND frontend. Builds on [structured-logging-api.md](structured-logging-api.md)
(OES-115: correlationId/requestId, LogSanitizer, logger) and [apm-tracing-metrics-api.md](apm-tracing-metrics-api.md)
(OES-116: OpenTelemetry traceId/spanId). Reuse them; never create a second correlation id, sanitizer or tracer.

## Decisions (confirm with the business)

1. **Platform: Sentry** (SaaS or self-hosted, same SDKs). `@sentry/node` and `@sentry/react`.
   Errors only: `tracesSampleRate: 0`, no Sentry tracing/profiling/replay (OES-116 OpenTelemetry owns
   traces; backend uses `skipOpenTelemetrySetup: true` so Sentry never installs a second OTel
   provider). Disabled (a true no-op, no network) when no DSN is configured (`SENTRY_DSN`,
   `VITE_SENTRY_DSN`) and always in tests. Initialization failures are caught and logged; the app
   always starts. Transport buffering/limits: bounded queue, `maxBreadcrumbs: 50`, a client-side
   rate limit (max 30 events/min/process, 10/min per fingerprint) with a counter metric
   `error_tracking_dropped_total{reason}`.
2. **Release & environment.** Backend `api@<id>`, workers `<worker>@<id>` (same id, the worker name
   from the queue/worker), frontend `web@<id>`. `<id>` = `RELEASE_VERSION` env when set (CI sets
   `YYYY.MM.DD.<run number>`), else `package.json` version + short git sha when available, else
   `dev`. `src/error-tracking/release.ts` (backend) and a `VITE_RELEASE` define (frontend) expose it.
   `environment` from the existing app env. Dist/`service` tag: `oes-api`, `oes-worker`, `oes-frontend`.
3. **What is captured (filtering/severity).** Levels: `info`, `warning`, `error`, `fatal` (CRITICAL
   = fatal). Backend: unexpected exceptions and every HTTP 5xx → `error` (`fatal` for uncaught
   exception/unhandled rejection/process crash, flushed before exit); DB/Redis/queue-publish/
   external-API/payment/storage/timeout failures → `error` tagged with `component`
   (`database|redis|queue|payment|email|sms|storage|integration`); security events (lockout, repeated
   token validation failure, repeated 403) → `warning`, deduplicated/rate limited; **normal 4xx,
   validation failures, 401/403/404/409/429 are NOT captured** (they stay logs/metrics). Frontend:
   render errors (boundary), unhandled exceptions/rejections, API failures that are 5xx, network
   failures (warning, deduplicated, not every offline poll), exam-critical failures (player init,
   paper load, answer save/sync after retries exhausted, submission, upload/download, browser
   compatibility, route/lazy-chunk load failures → ChunkLoadError gets one retry/reload hint) →
   `error`; 4xx/validation/`AbortError`/cancelled requests ignored (`ignoreErrors`, `denyUrls`
   for extensions).
4. **Priority and grouping.** Tag `priority` P0..P3 computed by a pure function from level +
   operation + component (P0: `fatal`, submission/finalize/data-integrity failures, 5xx burst on
   exam start/submit; P1: exam start/answer save/sync/resume/evaluation/payment failures; P2:
   other 5xx with workaround; P3: UI/non-critical). Tags: `service`, `environment`, `release`,
   `operation`, `component`, `exam.level`, `route` (template), `http.method`, `http.status_code`,
   `error.code`, `error.type`, `correlation_id`, `request_id`, `trace_id`, `span_id`,
   `queue`, `worker`, `provider`. Fingerprint = `[errorClass, errorCode ?? '', operation ?? route
   template, component ?? '']` (default Sentry fingerprint is kept as an additional `{{ default }}`
   only for unexpected exceptions without a code) so one failing route/operation is one issue, not
   one issue per student, attempt or message. Never put ids, urls with ids, or messages containing
   ids into the fingerprint (normalize numbers/uuids in messages via the sanitizer).
5. **Context (safe only).** `user: { id, role }` only (no email, username, IP: `sendDefaultPii:
   false`); contexts for browser/OS/device (frontend, from the SDK), `exam` context: `examId`,
   `examLevel`, `examCycleId`, `attemptId`, `examState`, `operation`; `queue` context: `queueName`,
   `messageId`, `jobId`, `retryCount`. Question ids only when operationally necessary. NEVER
   question text, options, correct answers, selected answers, webcam frames, snapshots, request or
   response bodies, headers, cookies, query strings with tokens. `beforeSend` and
   `beforeBreadcrumb` run the shared sanitizer (OES-115 LogSanitizer rules; frontend copy) on
   everything: tags, extra, contexts, breadcrumbs, exception messages, request data (the request
   object is replaced by `{ method, route }`), and drop events that still fail a final secret scan.
6. **Duplicate prevention.** A captured error is marked (symbol on the object / WeakSet) so the
   Express error middleware, the process handlers, the queue consumer and the boundary never report
   the same error twice; the logger's ERROR line carries `errorTracked: true` and the Sentry event
   id (`sentryEventId`) so logs link to the issue.
7. **Backend integration points**: `src/error-tracking/{error-tracker,error-context,error-sanitizer,
   release,priority}.ts`; `init` at the top of `src/telemetry.ts`/`server.ts` before routes (before
   the app is imported); the central `error-handler.ts`/`error-logger.middleware.ts` calls
   `errorTracker.captureException(err, context)` for 5xx/unexpected then returns the existing safe
   envelope (keep the project's `{ error: { code, message, details }, correlationId, requestId }`,
   NOT the ticket's `success` wrapper; 5xx message stays generic, no stack, no internals);
   `process.on('uncaughtException'|'unhandledRejection')` capture + flush + the existing shutdown;
   the queue consumer (`src/queue/queue.consumer.ts`) and the pollers (`polling-worker.ts`:
   evaluation, timeout, sweeps, notification/report/certificate/bulk/proctor/snapshot workers) call
   a `workerErrorHandler(workerName, message, error)` (`src/error-tracking/worker-error-handler.ts`)
   for: processing failure (capture when not retryable OR retries exhausted OR error is
   unexpected class; otherwise a breadcrumb + counter so retries don't flood), final retry, dead-
   letter movement (always `error`, tag `dead_letter: true`), external/DB failure. It never changes
   ack/retry/DLQ behavior. Exam-critical services add `errorTracker.addBreadcrumb` for key
   operations (start, answer save/sync, submit, evaluation queued/completed). Wrap
   with the OES-116 `traceId/spanId` from the active span and OES-115 correlation context
   (`getRequestContext`), and attach `oes.error_event_id` to the active span when present.
8. **Frontend integration points**: `src/error-tracking/{init,error-boundary,error-context,
   error-sanitizer}.ts(x)` (+ `breadcrumbs.ts`, `capture.ts`); `initErrorTracking()` called in
   `main.tsx` inside try/catch before render; a reusable `<AppErrorBoundary>` (class component) at
   the root and around the exam runner and each route outlet with a friendly fallback (no stack,
   shows "Reference: cor_…", Retry/reload and Go-to-dashboard actions, and in the exam runner a
   message that answers are saved safely when that is true), de-duplicated by an error key
   (message+component stack hash) so re-renders do not re-report; `window.onerror`,
   `unhandledrejection` capture; the central API error path (ApiError from the interceptor layer)
   reports 5xx/network failures with correlation/trace ids from the OES-115/116 scopes; breadcrumbs
   fed from the existing logger (`logger.info/warn` with `operation`) and router changes: route
   navigation, exam opened, instructions/paper loaded, answer save requested/completed/failed,
   network disconnected/reconnected, submission started/completed/failed, upload/download —
   operation names + safe metadata only (via the shared frontend sanitizer). Context: browser/
   OS/device from the SDK, release, environment, current route template, user id + role (from the
   auth store), correlation id, trace id/span id, exam/attempt ids when in the runner.
9. **Source maps & release (CI/CD, files only; nothing is deployed)**: frontend Vite build with
   `build.sourcemap: 'hidden'` (production), `@sentry/vite-plugin` (or `sentry-cli` in the workflow)
   uploads maps for release `web@<id>` and then **deletes the `.map` files from `dist`** so the CDN
   never serves them; `SENTRY_AUTH_TOKEN` only as a CI secret. Add workflow(s) under
   `.github/workflows/` (extend `backend-deploy.yml`/add `frontend-release.yml`): compute the
   release id, build, upload source maps, `sentry-cli releases new/finalize`, deploy, `releases
   deploys new`, post-deploy verification step (script `scripts/verify-error-tracking.mjs` sends a
   synthetic, clearly-labelled test event or checks the release exists, and fails the job only
   when explicitly required). Backend: release id baked via env, sentry-cli release + commits +
   deploy marker (sourcemaps not needed for Node unless the build is bundled; document `tsc`
   sourcemaps option and upload when `sourceMap` is on).
10. **Dashboards, alerts, workflow (files)** under `ops/error-tracking/`: Sentry saved-search/
    dashboard definitions (JSON for the Sentry API) for Frontend (JS errors, React rendering, browser
    /OS, by release, affected routes/users), Backend (API, DB, Redis, queue publishing, external, by
    service/release) and Exam Operations (answer save, submission, resume/sync, proctor,
    snapshot, evaluation failures); alert rule definitions (new critical production issue, spike,
    affected-users threshold, submission failure rate, answer-save failures, payment failures,
    DB connection failures, queue worker failures, crashes/restarts) with safe notification
    templates (service, environment, release, trace/correlation id); `README.md` (setup, DSNs,
    environments, RBAC/production access, data scrubbing server-side rules, retention, Jira
    integration, assignee/priority/status workflow NEW→TRIAGED→ASSIGNED→IN_PROGRESS→RESOLVED/
    IGNORED mapped onto Sentry's states + tags/ownership rules (CODEOWNERS-style
    `ownership` rules file `ops/error-tracking/ownership.rules`), troubleshooting, trace↔log
    navigation, sampling/rate limits).
11. **Tests**: sanitizer (both sides: secrets, answers/question fields, nested/cyclic, base64
    images), `beforeSend` drops/never leaks, priority function, fingerprint stability (same route
    different ids → same fingerprint), dedup, filtering (4xx not captured, 5xx captured), safe
    API error body (no stack/internals, has correlationId), worker handler (retry vs final vs DLQ,
    no change to ack/retry), uncaught exception path, tracker never throws and never blocks when the
    transport is down/slow (fake transport), disabled-without-DSN no-op, boundary behavior (render
    error captured once, fallback shows reference, retry works, no stack shown), global handlers,
    breadcrumbs sanitization, release tags, context ids. Use a fake Sentry transport/`@sentry/core`
    test utilities; never network.
12. **Performance evidence**: extend `scripts/observability-load-test.ts` with a case
    "error tracking on, transport failing/slow" and a burst of errors at 1,000 concurrent
    connections, record honest numbers in `docs/error-tracking-performance.md` (machine, runs,
    p50/p95 delta, failed requests = 0, dropped events counted).

## Endpoints
None new for business. (The OES-115 `/client-logs` and OES-116 `/client-telemetry` stay as they
are; the browser sends errors straight to Sentry through the DSN, with `tunnel` optional env
`VITE_SENTRY_TUNNEL` documented for ad-blocker environments.)

## Not built
Applying alert rules/dashboards or creating a Sentry project, Jira integration setup, session
replay, user feedback widget, uploading Node source maps unless the build produces them.

## Changes during implementation
(agents append deviations here)

### Backend as built

- **SDK version and OpenTelemetry.** `@sentry/node` 11 has no `skipOpenTelemetrySetup` option and no
  OpenTelemetry provider of its own to turn off. The tracker initializes with `tracesSampleRate: 0`,
  `defaultIntegrations: false` and only the dedupe, linked-errors and event-filter integrations, so
  the SDK installs no hooks, patches no modules and never competes with the OES-116 tracer. Process
  crashes are reported by our own handlers (`process-handlers.ts`), not by the SDK's integrations.
- **The safe API error body is unchanged.** The project's envelope
  `{ error: { code, message, correlationId, requestId, details? } }` is kept (not the ticket's
  `success` wrapper); it never carries a stack or an internal message.
- **Breadcrumbs live in the request or job context** (a `WeakMap` keyed by the OES-115 request
  context), not in the SDK's shared scope: without the SDK's HTTP integration the isolation scope is
  process-wide, so two students' requests would otherwise see each other's trail. Breadcrumbs are
  added by `instrumentService` for every instrumented exam, payment and notification operation
  (operation name and duration only) and by the queue consumer for retries.
- **Where the operation name comes from.** `instrumentService` remembers the innermost failing
  operation of an error (`noteErrorOperation`), so the 5xx report carries `operation:
  exam.answer.save` however far up it was caught; without one the request's operation field is used.
- **Providers and payments are reported where they fail.** `instrumentProvider` and the payment
  gateway wrapper report non-"expected" provider failures (not `not_found` / `conflict`) at the
  call, so a failure that its caller catches and only logs is still seen. The error is marked, so the
  HTTP handler never reports it twice.
- **Security events.** Only `FORBIDDEN`, `ACCOUNT_LOCKED` and `CAPTCHA_FAILED` are reported, as a
  `warning` tagged `component:security`, at most once a minute per fingerprint. Ordinary 401, 404,
  409, 429 and validation failures are never reported. Repeated token-validation failures are not
  separate: they are 401s.
- **Retries and dead letters.** A retry is a breadcrumb and a log line only, unless the error is a
  programming error (TypeError, ReferenceError, RangeError, SyntaxError), which is reported at once.
  A dead letter and an unrecordable dead letter (`abandoned`) are always reported with
  `dead_letter:true`. A failed polled job is reported (one event per issue per minute at most).
  Worker events use the release `<queue>-worker@<id>` and the tag `worker`; the HTTP process stays
  `api@<id>`. Queue handling itself (ack, retry, dead letter) is unchanged.
- **Exam breadcrumbs for "start", "answer save/sync", "submit", "evaluation"** come from the existing
  OES-116 service wrappers; no extra call sites were added to the exam services.
- **The last check.** `scrubEvent` drops (and counts `error_tracking_dropped_total{reason=
  secret_scan}`) an event in which a JWT, bearer token, inline image or private key still appears
  after sanitizing. The sanitizer keys also remove `body`, `data`, `email`, `phone`, `address`,
  `dateOfBirth`, `ip`, `userAgent`, answers and question fields from tags, extras, contexts and
  breadcrumbs. Exception messages keep ordinary numbers (an attempt number is not a secret); they
  are normalized (ids replaced) only inside the grouping fingerprint.
- **Limits.** 30 events a minute per process and 10 per issue a minute (both configurable); the
  drops are counted by reason (`rate_limit`, `fingerprint_limit`, `duplicate`, `secret_scan`,
  `sdk_error`). The SDK's flush timers are unref'd, so the shutdown flush is bounded by its timeout
  and a transport that never answers cannot delay exit more than 2 s.
- **Configuration.** `SENTRY_DSN`, `RELEASE_VERSION`, `ERROR_TRACKING_SERVICE_NAME`,
  `ERROR_TRACKING_MAX_EVENTS_PER_MINUTE`, `ERROR_TRACKING_MAX_PER_FINGERPRINT_PER_MINUTE`. The DSN is
  optional in every environment (a deployed process without it only logs a start-up warning).
  `src/telemetry.ts` starts the tracker before the application loads; `server.ts` installs the
  process handlers and flushes on shutdown.
- **Release and CI.** `.github/actions/release-id` (one id per run), the backend deploy workflow
  (release steps, `RELEASE_VERSION` baked into the image through `--build-arg`, deploy marker, verify
  step; all skipped when `SENTRY_ORG`/`SENTRY_PROJECT` are not set) and
  `scripts/verify-error-tracking.mjs` (confirms the release and its deploy marker; it sends no
  synthetic error to production unless run with `--send-test-event`). **Not** done here: the
  frontend release workflow with source-map upload (the frontend agent's part) and source-map upload
  for the backend (Node runs with `--enable-source-maps`, so stack traces arrive mapped).
- **Dashboards and alerts** are Sentry API payloads under `ops/error-tracking/` (not applied).
  Failure rates against traffic come from the Prometheus rules of OES-116.
- **Metrics added**: `error_tracking_events_total{level,component}` and
  `error_tracking_dropped_total{reason}`.
- **Tests**: `tests/unit/error-tracking-sanitizer|rules|queue.test.ts`, `error-tracker.test.ts`,
  `tests/integration/error-tracking.test.ts`, all against a fake transport (no network).
