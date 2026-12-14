# Error tracking (Sentry): setup, dashboards, alerts and workflow

Contract: [docs/error-tracking-api.md](../../docs/error-tracking-api.md). Builds on the structured
logs of OES-115 (`correlationId`, `requestId`) and the traces of OES-116 (`traceId`, `spanId`).
Nothing in this folder is applied automatically: it is configuration to import into the approved
Sentry organization (SaaS or self-hosted, the SDK is the same).

## What the application does

| Part | Behavior |
| --- | --- |
| Backend (`api`) | `@sentry/node`, errors only (`tracesSampleRate: 0`: OpenTelemetry owns traces). Starts first in `src/telemetry.ts`, before the routes load. A no-op without `SENTRY_DSN` and in tests. |
| Workers | Queue consumers and polled jobs report in the same process; the event release is `<queue>-worker@<id>`, tag `worker`. A retry is a breadcrumb; the final failure and every dead letter are reported (`dead_letter:true`). Ack, retry and dead-letter handling is untouched. |
| What is reported | Unexpected exceptions and every HTTP 5xx (`error`), process crashes (`fatal`, flushed before exit), database / Redis / queue / provider / payment / storage failures (tag `component`), access denials and lockouts as a throttled `warning` (`component:security`, once a minute per route). **Not reported:** validation failures and ordinary 4xx (401/404/409/429), they stay logs and metrics. |
| Context (safe only) | `user` = id and role; tags `service environment release operation component route http.method http.status_code error.code error.type correlation_id request_id trace_id span_id queue worker provider priority dead_letter`; contexts `exam` (ids, level, state) and `queue` (queue, message id, retry count). |
| Never captured | Passwords, OTPs, tokens, cookies, authorization headers, request/response bodies, student answers, question text, correct answers, webcam frames, snapshots, email, phone, address, date of birth, IP. Removed in the SDK (`beforeSend`, `beforeBreadcrumb`) and an event that still looks like it holds a secret is dropped. Enable Sentry's server-side data scrubbing as a second layer (below). |
| Failures of the tracker | Capturing only queues the event. A dead or slow Sentry never fails or delays a request, an answer save or a submission. The client limits itself to 30 events a minute per process and 10 per issue a minute (`ERROR_TRACKING_MAX_EVENTS_PER_MINUTE`, `ERROR_TRACKING_MAX_PER_FINGERPRINT_PER_MINUTE`); drops are counted in `error_tracking_dropped_total{reason}`. |

## Configuration

| Variable | Meaning |
| --- | --- |
| `SENTRY_DSN` | Backend DSN (a secret-ish value: keep it in the secret store). Unset = tracking off. |
| `RELEASE_VERSION` | Release id set by CI (`YYYY.MM.DD.<run number>`, baked into the image). Without it: package version + commit, or `dev`. |
| `ERROR_TRACKING_SERVICE_NAME` | Release prefix of this process (`api` by default; a separate worker deployment sets e.g. `evaluation-worker`). |
| `APP_ENV` | The Sentry environment (`production`, `staging`...). |

Create one Sentry project per application (`oes-backend`, `oes-frontend`) and one environment per
deployment. The CI secret `SENTRY_AUTH_TOKEN` (scopes `project:releases`, `org:read`) and the
variables `SENTRY_ORG`, `SENTRY_PROJECT` are set per GitHub Environment; without them the release
steps are skipped.

## Releases

`.github/actions/release-id` creates the id once per run; the deploy workflow bakes it into the
image (`RELEASE_VERSION`), creates the release `api@<id>` with its commits, marks it deployed to the
environment after the rollout, and `scripts/verify-error-tracking.mjs` confirms the release and its
deploy marker exist (it sends no error to production; `--send-test-event` is for a one-off manual
check). Backend stack traces arrive already mapped to `src/` because Node runs with
`--enable-source-maps`. Frontend source maps are uploaded and removed from the public bundle by the
frontend release workflow. Search a regression with `release:api@2026.10.30.7` or the Releases
page.

## Dashboards and alerts

Import with the Sentry API (replace `<org>`; an auth token with `org:write`):

```
curl -X POST https://sentry.io/api/0/organizations/<org>/dashboards/ \
  -H "Authorization: Bearer $SENTRY_AUTH_TOKEN" -H "Content-Type: application/json" \
  -d @dashboards/exam-operations.json
```

- `dashboards/frontend-errors.json`, `backend-errors.json`, `exam-operations.json`.
- `alerts/issue-alerts.json` (new P0/P1 error, regression, 10x spike, many affected users,
  security signal) and `alerts/metric-alerts.json` (submission, answer-save, payment, database,
  dead-letter, crash counts). Failure **rates** against traffic (submission failure rate, answer-save
  failure rate) come from the Prometheus rules of OES-116 (`ops/observability/`), because Sentry
  does not know the number of successful requests.
- Alert text carries only safe references (service, environment, release, `trace_id`,
  `correlation_id`).

## Issue workflow

Sentry states map to the workflow of the ticket:

| Workflow | In Sentry |
| --- | --- |
| NEW | Unresolved, "For Review" |
| TRIAGED | Priority set (tag `priority` is pre-filled by the SDK: P0 to P3) and a severity level |
| ASSIGNED | Assignee (set automatically from `ownership.rules`; P0/P1 also go to the on-call team) |
| IN_PROGRESS | Linked Jira issue (Jira integration; the P0 alert rule creates the ticket) |
| RESOLVED | Resolved "in next release" (a regression reopens it and fires the regression alert) |
| IGNORED | Archived (until escalating / for N occurrences / forever) with a resolution note |

Issues group by error class + code + operation (or route template) + component, **not** by
student, attempt or message, so one failing operation is one issue. A fingerprint never contains
ids.

## Access and privacy

- Project and organization membership is RBAC: engineering and operations only; production events
  are limited to the project's teams; no student-facing access. Audit-log access for Sentry admins.
- Turn on **Data Scrubber**, **Use Default Scrubbers** and **Prevent Storing of IP Addresses**
  (Project Settings > Security & Privacy), add the sensitive fields `answer`, `answers`,
  `selectedOption`, `questionText`, `snapshot`, `otp`, `cardNumber` as additional scrubbers. These
  repeat what the SDK already removes.
- Retention: follow the organization policy (suggested 90 days of events); issues and release data
  are kept longer by Sentry.

## From an error to the trace and the logs

1. Open the event: tags `trace_id`, `span_id`, `correlation_id`, `request_id`.
2. Trace: search `trace_id` in the tracing backend (Tempo/Jaeger/OpenSearch APM) of OES-116.
3. Logs: search `correlationId:<value>` (the whole business operation, browser to worker) or
   `requestId:<value>` (one HTTP request) in the log platform of OES-115. The log line of the error
   has `sentryEventId` and `errorTracked:true`, so the way back is `sentryEventId:<id>` in the
   events search.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No events | `SENTRY_DSN` set? `APP_ENV` is not `test`? Look for the start-up warning "SENTRY_DSN is not set". `error_tracking_events_total` should increase. |
| Fewer events than errors | Rate limit or dedup: `error_tracking_dropped_total{reason}` (`rate_limit`, `fingerprint_limit`, `duplicate`). A 4xx is never reported by design. |
| Events missing in a crash | The process flushes for up to 2 s; a hard kill (SIGKILL / OOM) cannot. |
| An event was dropped as `secret_scan` | A value still looked like a token after sanitizing. Find the call site that put it in the message or tags. |
| Wrong release | `RELEASE_VERSION` was not baked into the image; check the `docker build` arguments. |
