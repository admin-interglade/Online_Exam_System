# Admin support: student attempt timeline, health checks and log retention

Single source of truth for backend AND frontend. This document is the confirmation of the API
response schemas, role permissions, permitted search fields, timeline event metadata, pagination
format and health-status integration that the ticket asks to confirm before frontend work.
Routes under `/api/v1` (the ticket's `/api/admin/support/...` paths map to
`/api/v1/admin/support/...`). Envelopes `{ data }` / `{ error: { code, message, details },
correlationId, requestId }` (not the ticket's `success` wrapper), session cookie, UUID ids, UTC `Z`
instants. Reuses OES-115 logging, OES-116 tracing/metrics, OES-117 error tracking, OES-118 ops
module (`src/modules/operations`) and the audit service. No other new endpoints.

## Decisions (confirm with the business)

1. **Roles / permissions.** New permission `support:read` for `PORTAL_ADMIN` and
   `ORGANIZATION_ADMIN`; the organization admin sees only their own organization's students (404 for
   anything else, never a 403 that reveals existence). `SCHOOL_ADMIN` is **not approved by default**:
   a system setting `support.school-admin-access` (boolean, default `false`, editable by portal
   admin through the settings API) switches it on, and then a school admin is restricted to students
   of their own school (same 404 rule), read-only. Students, visitors and every other role: 403.
   The check is server-side on every call; the frontend only hides navigation.
2. **Search fields.** `GET /admin/support/students/:studentId/attempts` where `studentId` is the
   student profile UUID (the id the admin screens already show). The ticket defines no email/mobile
   lookup endpoint, so **email and mobile search are not offered** (documented limitation; adding
   them needs an approved endpoint). Attempt search is by attempt UUID through the timeline
   endpoint. A malformed id is 400 `VALIDATION_FAILED`; an unknown or out-of-scope id is 404
   `STUDENT_NOT_FOUND` / `ATTEMPT_NOT_FOUND`.
3. **Audit.** Every successful and refused lookup is audited
   (`support.student-attempts.viewed`, `support.attempt-timeline.viewed`, outcome, actor, target
   student/attempt ids, filters, page; no returned data), carrying the correlation id.
4. **Sensitive data.** Nothing returned by default: answers, question text/options/keys, passwords,
   OTPs, tokens, session ids/secrets, cookies, payment card/credentials, snapshots/images, email,
   phone, address, date of birth, IP addresses (use a coarse `ipHash`-free approach: no IP), device
   fingerprint. The summary carries only ids, level, status and times; the student block carries
   `studentId`, display name initials (`"A. S."`) and school name. Event `metadata` is built from a
   per-event-type allow-list, then run through the OES-115 sanitizer. Question references are
   question numbers only (never question ids or text).
5. **Timeline sources** (aggregated in one server-side ordered, paginated query, never loading all
   events): login/session events of the student around the attempt (login success/failure, logout,
   session replaced/terminated; from login sessions and the auth audit records), eligibility check
   and exam start (attempt row + audit), question paper loaded (attempt question snapshot), answer
   saved and answer synchronization (answer versions / sync records; one event per saved
   answer, collapsed by the server into bursts per minute is NOT done: they are individual events but
   paginated), network disconnected/reconnected and resume (proctor/runner events and
   `exam_attempt_sessions`), browser/system-check failures, fullscreen events, proctor events and
   warnings (proctoring events), snapshot processing status (`exam_snapshots`/monitoring tables), manual
   / timeout / forced submission (`exam_submissions`), evaluation status (evaluation jobs, queued /
   started / completed / failed), result publication (results/publication state). Where a source does
   not exist for this deployment, that type is simply never emitted. Each source is queried with
   indexed ranges (add indexes in the migration if missing) and the merge is a `UNION ALL` ordered by
   `(occurred_at, source rank, id)` with `LIMIT/OFFSET` pushed into SQL.
6. **Event shape** (`data.items[]`):
   ```json
   { "id": "string (stable, source-prefixed)", "occurredAt": "…Z",
     "type": "EXAM_STARTED", "status": "SUCCESS", "title": "Exam started",
     "description": "Attempt 1 started.", "correlationId": "cor_… | null",
     "requestId": "req_… | null", "service": "oes-api | oes-worker | oes-frontend | null",
     "source": "RUNNER | AUTH | PROCTORING | SUBMISSION | EVALUATION | RESULTS | SYSTEM | AUDIT",
     "metadata": { "…allow-listed scalars…": "…" } }
   ```
   `type` enum: `LOGIN_SUCCESS, LOGIN_FAILED, LOGOUT, SESSION_REPLACED, ELIGIBILITY_CHECKED,
   EXAM_STARTED, QUESTION_PAPER_LOADED, ANSWER_SAVED, ANSWER_SYNCED, NETWORK_DISCONNECTED,
   NETWORK_RECONNECTED, EXAM_RESUMED, SYSTEM_CHECK_FAILED, FULLSCREEN_EXITED, FULLSCREEN_ENTERED,
   PROCTOR_EVENT, PROCTOR_WARNING, SNAPSHOT_PROCESSED, SNAPSHOT_FAILED, SUBMITTED_MANUAL,
   SUBMITTED_TIMEOUT, SUBMITTED_FORCED, EVALUATION_QUEUED, EVALUATION_COMPLETED,
   EVALUATION_FAILED, RESULT_PUBLISHED`. `status` enum: `SUCCESS | FAILED | WARNING | PENDING |
   RECOVERED` — chosen by the server (e.g. a reconnect that synced pending answers is `RECOVERED`;
   the frontend never infers it). Unknown `type`/`status` from a newer backend are rendered
   generically by the frontend, never dropped.
7. **Endpoints.**
   - `GET /admin/support/students/:studentId/attempts` → `{ data: { student: { studentId,
     displayName, schoolName, categoryName }, attempts: [{ attemptId, examId, examName, examLevel
     ('LEVEL_1'|'LEVEL_2'|'LEVEL_3'), attemptNumber, status, startedAt, submittedAt | null }] } }`,
     newest first, max 100 attempts (no pagination needed; `truncated: true` if more). Empty list when
     none.
   - `GET /admin/support/attempts/:attemptId/timeline?page=1&limit=50&from=&to=&eventType=` →
     `{ data: { attempt: { attemptId, studentId, examId, examName, examLevel, status, startedAt,
     submittedAt | null }, items: [...events ascending by occurredAt...], pagination: { page, limit,
     totalItems, totalPages }, links?: { dashboardUrl?, logsUrl?, traceUrl?, errorUrl? } } }`.
     `limit` 1..200 (default 50), `from`/`to` ISO instants (`from <= to`), `eventType` one or a comma
     list of the enum (unknown value 400). `links` only when the matching base URL env
     (`GRAFANA_BASE_URL`, `LOGS_BASE_URL`, `TRACE_BASE_URL`, `SENTRY_BASE_URL`, already used by
     `ops/alerting/links.yml`) is configured; the frontend never builds monitoring URLs.
   - `Cache-Control: private, no-store`; rate limit 60/min per user.
8. **Health checks.** `/health/live` (process only) and `/health/ready` (database critical, queue
   relay, redis optional, from OES-116) must answer **200** when ready and **503** with the
   dependency map when a critical dependency fails or the process is draining; responses never
   contain connection strings or secrets. Worker-only deployments (`QUEUE_WORKERS_ENABLED=true`,
   HTTP serving disabled or a separate process) expose the same two endpoints on `WORKER_HEALTH_PORT`
   (optional; default off) so each independently deployed service has probes. Verify the existing
   behaviour and tests, fix gaps, and document in `docs/observability.md` + `docs/deployment.md`.
   **No health dashboard API is added** (the ticket says none is defined): the support screens do
   not call the health endpoints; the existing operations readiness screen stays as is.
9. **Log retention policy.** `docs/log-retention.md` (policy, owners, legal sign-off placeholders) and
   `ops/logging/retention/` (OpenSearch ISM policy, Loki `limits_config`/compactor retention,
   CloudWatch log-group retention commands) for the external stores; categories and proposed periods:
   application 30 d hot + 90 d archive, security/auth 12 months, payment 7 years, exam/proctoring
   operational events 12 months (raw snapshots per the existing storage policy), audit ≥ 7 years,
   queue/ops housekeeping short. The application-owned PostgreSQL tables get an optional
   **retention job** (poller, `RETENTION_ENABLED=false` by default, `RETENTION_DRY_RUN=true` by
   default) that only touches an explicit allow-list of housekeeping tables (e.g. completed
   `queue_messages`, resolved `ops_alert_events`, delivered outbox events, expired idempotency rows,
   expired login/OTP records) by age from settings `retention.<category>.days`; it never deletes
   audit, payment, exam, result, certificate or proctoring evidence; each run writes `retention_runs`
   (table, cutoff, matched, deleted, dryRun, startedAt, finishedAt, error) and an audit entry; batched
   deletes with a time budget so it cannot lock tables. Env `RETENTION_*` in `.env.example`.
10. **Frontend** (existing portal conventions: `features/admin-support/` with
    `SupportSearchPage`, `AttemptTimelinePage`, components for the search forms, attempt list,
    summary, timeline view/event, filters, pagination; service with strict parsers (pagination
    inside `data`), hooks, route guard on `support:read` (+ the backend decides school-admin access:
    a 403 shows the access-denied screen), nav entry "Support → Student Attempt Timeline" visible to
    users with `support:read`). Search Student ID (UUID, required) and Attempt ID (UUID) tabs, no
    email/mobile fields. States: loading, empty, not found, validation, 401/403 access denied,
    503/timeout/network "service unavailable" with retry, error display with the backend
    `correlationId`/`requestId` and copy buttons; filters from/to/eventType kept across pages;
    previous/next with current page and total; duplicate requests prevented (abort previous, disable
    while loading); a large timeline (e.g. 5,000+ events) is only ever loaded one page at a time;
    only server-provided https links are opened (new tab, noopener noreferrer); never logs or stores
    the response in browser storage, console or error tracking (add the support routes to the
    sensitive-payload exclusion of the logger/error-tracking).
11. **Tests.** Backend: permission matrix (portal/org/school(off,on)/student), tenant and school
    isolation (404), id validation, pagination/filter/ordering, event enum/status, allow-list
    metadata and absence of forbidden fields (answers, tokens, email, phone), audit written for
    success and refusal, `links` only when configured, a large timeline (≥ 20,000 events across
    sources) answers a page quickly (report the measured time), health 200/503 behaviour, worker
    health port, retention job (dry-run, allow-list only, never touches protected tables, batching).
    Frontend: forms/validation, guards, states, filters + pagination, copy action, link safety,
    sanitization/no-storage, parsers with unknown enum values.

## Not built
Email/mobile student search, a health dashboard API, deleting protected data, applying retention to
external log stores (policy files only), exporting a timeline, replaying answers.

## Changes during implementation
- **Permission and the School Admin switch.** `support:read` is granted to all three admin roles in the
  matrix and the migration (`202612240001_admin_support`); the setting `support.school-admin-access`
  (organization scope, boolean, default `false`) gates School Admins on the server: off, they get
  **403 `SUPPORT_ACCESS_DISABLED`** (audited as `...refused`, reason `school-admin-off`); on, they see only students and
  attempts of their own school. The navigation permission therefore shows for a School Admin even
  while the switch is off; the screen then shows the access-denied state from that 403. (A permission
  that depends on a setting would have needed a change to the session's permission list.)
- **Errors.** New codes `STUDENT_NOT_FOUND` (404) and `SUPPORT_ACCESS_DISABLED` (403). An id of another
  organization or school, an unknown id, and a user that is not a student all answer the same 404. A
  non-UUID id, an unknown `eventType`, `limit` outside 1..200, `page` < 1, an invalid instant or `from` after `to`
  answer 400 `VALIDATION_FAILED`. Refusals (403/404) are audited as `support.<lookup>.refused` with outcome `denied`;
  400s are not (there is no target).
- **Pagination keys.** The timeline's `pagination` is `{ page, limit, pageSize, totalItems, totalPages }`:
  `limit` is the ticket's name, `pageSize` repeats it for the project's list parsers. `page` past the end returns an
  empty `items` with the true totals.
- **Display name.** `student.displayName` is initials ("A. S. R."), never the name; the student block carries no
  email, phone, address, date of birth or guardian.
- **Sources that exist and what they give.** Emitted: `LOGIN_SUCCESS/FAILED`, `LOGOUT`, `SESSION_REPLACED` (sessions that
  ended in the window from 12 h before the attempt to 6 h after it ended, plus second-device proctoring events),
  `EXAM_STARTED`, `QUESTION_PAPER_LOADED` (the paper is composed at start: one event with the question count; the
  browser's fetch is not logged), `ANSWER_SAVED` (**one event per answered or marked question with its latest
  version**, not one per change: the database keeps only the latest state), `SYSTEM_CHECK_FAILED`,
  `NETWORK_DISCONNECTED/RECONNECTED` (reconnect is `RECOVERED`), `EXAM_RESUMED`, `FULLSCREEN_EXITED`, `PROCTOR_EVENT`,
  `PROCTOR_WARNING`, `SNAPSHOT_PROCESSED/FAILED` (`PENDING` while received), `SUBMITTED_*`, `EVALUATION_QUEUED/COMPLETED/FAILED`,
  `RESULT_PUBLISHED`. **Never emitted today** (no source records them): `ELIGIBILITY_CHECKED`, `ANSWER_SYNCED` (a sync
  saves through the same path as a save), `FULLSCREEN_ENTERED`. They stay in the enum for a future source. Proctoring
  `SESSION_STARTED/ENDED` are hidden (bookkeeping).
- **Correlation ids.** Present where a source stores one: sign-ins, proctoring events and the audit records of start,
  submission, proctor flags and refused resumes. `requestId` is always `null` (no source stores it).
- **Links** use `GRAFANA_BASE_URL`, `LOGS_BASE_URL`, `TRACE_BASE_URL`, `SENTRY_BASE_URL` (new optional settings, https only, an
  http base is dropped); the dashboard link is `<grafana>/d/oes-exam-operations`, the logs/trace/error links search by the
  attempt id. The rate limit is `SUPPORT_RATE_LIMIT_PER_MINUTE` (60) per account.
- **Health.** Verified: `/health/live` is dependency-free; `/health/ready` is 200 `ok`/`degraded` and 503 `unavailable` (a failed
  critical check or a draining process) with the `dependencies` map and no connection details; the existing tests already
  covered ok and critical-failure, and two were added (degraded, draining). New: `WORKER_HEALTH_PORT` (0 = off) starts
  a server that answers only the two probes with the same body and status (`src/observability/worker-health-server.ts`);
  `readinessBody` is shared with the API route. No health dashboard endpoint was added.
- **Retention is not per organization and not a setting row.** Because the housekeeping tables are platform-wide, the job
  is configured by environment (`RETENTION_ENABLED`, `RETENTION_DRY_RUN`, `RETENTION_INTERVAL_HOURS`, `RETENTION_BATCH_SIZE`,
  `RETENTION_RUN_BUDGET_SECONDS`, `RETENTION_OVERRIDES`), not by `retention.<category>.days` settings. The allow-list is the four
  tables `exam_submission_idempotency`, `otp_verification_attempts`, `auth_sessions`, `login_events`: the queue monitor already
  purges published outbox events, consumer de-duplication records and handled dead letters, and the proctoring job already
  purges snapshots and events by `retention_until`, so neither is duplicated. Overrides below a table's floor, or for an
  unlisted table, stop the process at startup.
- **Not built.** Email/mobile search, exports, a health dashboard API, and applying the external-store retention files
  (policy files only).
