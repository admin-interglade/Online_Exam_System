# Alerting, on-call setup, incident runbooks and exam-window monitoring

Contract for backend AND frontend. Builds on OES-115 ([structured-logging-api.md](structured-logging-api.md)),
OES-116 ([apm-tracing-metrics-api.md](apm-tracing-metrics-api.md), metrics names, `ops/observability/`) and OES-117
([error-tracking-api.md](error-tracking-api.md)). Reuse their metric names, labels, sanitizer, health registry,
queue monitor and dashboards. Envelopes `{ data }` / `{ error }`, session cookie, UUIDs, UTC `Z`.

## Decisions (confirm with the business; the ticket asks to confirm these before building)

1. **Platform = what OES-116 already assumes**: Prometheus rules + Alertmanager + Grafana, logs in
   OpenSearch/Loki/CloudWatch, errors in Sentry; **PagerDuty** as the on-call platform (it is in the
   approved list of the ticket); Slack and email as extra receivers. Nothing new is introduced;
   receivers read their keys from secret files/env placeholders (never committed). The on-call schedule,
   names, phone numbers and escalation timings live in PagerDuty; the repo only documents them
   (`docs/operations/on-call.md`) and never hardcodes a person. Escalation timers (P0: ack within 5 min
   → secondary → engineering lead) are PagerDuty escalation-policy settings documented in the repo;
   the app records the escalation events it receives.
2. **Configurable thresholds.** Prometheus rules compare a metric to a **threshold metric** the app
   exposes, so thresholds change without editing rules: `oes_alert_threshold{alert,level,mode}`
   (level `warning|high|critical`, mode `normal|exam`) and `oes_alert_for_seconds{alert,mode}`, and the
   mode flag `oes_exam_window_active` (0/1). Rules use e.g.
   `http p95 > on() group_left oes_alert_threshold{alert="api_p95",mode=...}` with a recording rule
   `oes:alert_threshold:effective{alert,level}` = exam value when `oes_exam_window_active == 1` else normal.
   Thresholds are stored in `ops_alert_profiles` (defaults seeded from the ticket examples: API p95 warn 500 ms
   normal / 400 ms exam, critical configurable / 500 ms exam; disk 70/80/90 %; certificate 30/14/7 days;
   5xx rate, answer-save, submission, queue depth/age per queue, DB pool, Redis, restarts…) and edited
   through the admin API below (permission-protected, audited, validated).
3. **Severity** P0..P3 (config `severity` per alert in the catalog). Exam-related alerts are bumped one
   level (P1→P0 at most; P2→P1) while `oes_exam_window_active == 1` through a rule label rewrite.
4. **Grouping, dedup, inhibition, maintenance** in `ops/alerting/alertmanager.yml`: group_by
   `[alertname, service, environment]`, repeat/interval timings per severity, inhibit rules
   (PostgreSQLDown inhibits API/worker/payment/evaluation DB-symptom alerts; ExamOutage inhibits
   individual exam-API alerts; RedisDown inhibits cache-degradation alerts; provider-down inhibits its
   per-error alerts; node down inhibits pod alerts), time-based mute intervals for planned maintenance
   AND an app-managed maintenance mechanism: the app exposes `oes_maintenance_active{scope}` and
   Alertmanager inhibits alerts whose `maintenance_scope` matches, **except** labels
   `security="true"` or `availability="critical"` which are never suppressed. Maintenance windows are
   created in the app (below), the on-call team is notified before they start (Slack/email message
   through the existing notification queue) and normal alerting resumes automatically at the end.
5. **Alert content**: every alert annotation has `summary`, `description` with current value and
   threshold and duration, `service`, `environment`, `route` (template) when relevant, and the links
   `dashboard_url`, `logs_url`, `trace_url`, `error_url`, `runbook_url` built from
   `ops/alerting/links.yml` templates (base URLs from env, e.g. `GRAFANA_BASE_URL`, `LOGS_BASE_URL`,
   `TRACE_BASE_URL`, `SENTRY_BASE_URL`, `RUNBOOK_BASE_URL`). No student/auth/payment data: labels are
   low-cardinality only, the webhook receiver re-sanitizes.
6. **Alert catalog** `docs/operations/alert-catalog.md` + `ops/alerting/rules/*.yml` covering sections 5.1–5.8
   (api, exam operations, queues/workers for all 8 queues, payments incl. webhook failures, postgres,
   redis, infrastructure with 70/80/90 disk, certificate expiry (blackbox_exporter `probe_ssl_earliest_cert_expiry`;
   30/14/7 days), external services (payment gateway, email, SMS/WhatsApp, object storage, CDN),
   plus meta-alerts: Alertmanager/Prometheus down, webhook delivery failure, exam-window job stuck. Each rule
   has a `promtool test rules` unit test under `ops/alerting/tests/` (run `promtool` in CI when available;
   always validate the YAML structure with a Node test in the repo).
7. **Backend module `src/modules/operations`** (new; tables migration `202612230001_operations`):
   - `ops_alerts` (id, fingerprint unique per active alert, alertname, severity, status
     `TRIGGERED|ACKNOWLEDGED|INVESTIGATING|MITIGATED|RESOLVED`, service, environment, route, summary,
     description, current_value, threshold, labels jsonb (allow-listed keys), links jsonb, started_at,
     detected_at, acknowledged_at/by, resolved_at, last_seen_at, occurrence_count, incident_id,
     escalation_level), `ops_alert_events` history,
   - `ops_incidents` (id, number `INC-YYYY-NNNN`, title, severity, status same lifecycle, started_at,
     detected_at, acknowledged_at, mitigated_at, resolved_at, affected_service, affected_functionality,
     owner_user_id, root_cause, resolution_notes, follow_up_actions jsonb[], jira_key, runbook,
     related alert ids, created_by), `ops_incident_events`,
   - `ops_maintenance_windows` (id, title, scope, starts_at, ends_at, suppress jsonb, created_by,
     notified_at, status), `ops_alert_profiles` (alert key, mode, level, threshold, for_seconds,
     severity, enabled), `ops_exam_windows` (exam_id, exam_cycle_id, start_time, end_time,
     grace_period_minutes, alert_profile, prep_minutes, status `SCHEDULED|PREPARING|ACTIVE|GRACE|DONE`),
     `ops_readiness_runs` (id, exam_id nullable, started_at, completed_at, overall, results jsonb,
     triggered_by).
   - **Alert webhook**: `POST /api/v1/operations/alertmanager-webhook` (not session auth: shared-secret
     bearer `ALERT_WEBHOOK_TOKEN`, ≥32 chars, required in staging/production; Alertmanager `webhook_configs`
     points here as the "OES record" receiver). Idempotent by fingerprint (firing → upsert/increment;
     resolved → RESOLVED), payload sanitized/allow-listed, size ≤ 256 KB, rate limited, **never fails
     an exam request**; failure only affects the alert record, never blocks (errors logged).
     P0/P1 firing alerts auto-create or link an incident (idempotent) when `OPS_AUTO_INCIDENTS=true`
     (default true); PagerDuty incident id/URL stored when the payload carries it.
   - **Exam-window scheduler** (poller via `polling-worker`, every 60 s): reads upcoming/ongoing
     exams (`exams.starts_at/ends_at`, status PUBLISHED, levels online and in-person) and upserts
     `ops_exam_windows` (prep default 60 min before start, grace default 30 min after end,
     `alert_profile` `exam`); sets the gauge `oes_exam_window_active`, exports `oes_exam_window_info`
     (low-cardinality: state only, no exam ids), writes audit + a structured log on every transition and
     publishes the threshold gauges for the current mode; admins can edit prep/grace/profile per window
     or disable one (audited).
   - **Readiness checks** (`POST /operations/readiness/run`, `GET /operations/readiness/latest`):
     API health, PostgreSQL, Redis, queue (relay lag), workers (heartbeat/active), object storage
     (head/list on the configured store, safe), CDN (HEAD of configured URL, optional), payment
     service (gateway health when enabled), notification service (queue/provider health), TLS certs
     (days remaining of configured hostnames `OPS_TLS_HOSTS`), capacity (CPU/memory of the process vs
     limits, DB pool headroom, queue consumer capacity). Each check `{ name, status ok|warn|fail|skipped,
     message, durationMs }` with a 3 s timeout, safe messages only. Also run automatically at
     window `PREPARING` and stored. The result feeds the frontend and the dashboard.
8. **Admin API** (`/api/v1/admin/operations`, new permissions `operations:read` and
   `operations:manage`, PORTAL_ADMIN and ORGANIZATION_ADMIN for read, PORTAL_ADMIN for manage; school
   admins and students never; every mutation audited):
   - `GET /alerts/summary?environment=&range=` → `{ active, bySeverity{P0..P3}, byStatus, byService[], }`;
     `GET /alerts?status=&severity=&service=&environment=&from=&to=&page=&pageSize=` →
     `{ data: { items, pagination } }`; `GET /alerts/:id` (detail incl. links, history, incident);
     `POST /alerts/:id/acknowledge`, `POST /alerts/:id/status { status, note }`.
   - `GET /incidents?status=&severity=&owner=&page=` / `GET /incidents/:id` /
     `POST /incidents` (from alert or manual) / `PUT /incidents/:id` (owner, status transitions
     validated forward-only except reopen RESOLVED→INVESTIGATING with note, root cause, resolution notes,
     follow-ups, jira key, runbook) / `POST /incidents/:id/notes`.
   - `GET|POST|PUT|DELETE /maintenance-windows`, `GET|PUT /alert-profiles`,
     `GET /exam-windows`, `PUT /exam-windows/:examId`.
   - `GET /exam-dashboard?examId=&examCycleId=&range=15m|1h|6h&environment=` → one JSON of the
     Section 14 metrics: `{ asOf, window: { state, examId?, startsAt, endsAt }, sessions: { activeStudents,
     activeAttempts, byLevel{} }, rates: { startsPerMinute, answersSavedPerMinute, submissionsPerMinute },
     failures: { answerSaveFailureRate, submissionFailureRate, answerSyncFailures }, api: { p95Ms, p99Ms,
     http5xxRate, requestRate }, queues: [{ name, depth, oldestAgeSeconds, dlq, consumers }],
     evaluationBacklog, proctorBacklog, database: { poolActive, poolIdle, poolWaiting, available },
     redis: { status, hitRate }, process: { cpuPercent, memoryPercent }, workers: [{ name, status,
     active, lastRunAt }] }`, computed server-side from the existing OES-116 registry values, the queue
     monitor and `exam_attempts`/answers tables (cached ≤ 5 s, aggregates only, no student data).
     Infra-level CPU/disk/network of other hosts stays in Grafana (documented link).
   - All lists use `{ data: { items, pagination } }`, error codes in the existing catalog.
9. **Runbooks and operations docs** (repo, markdown): `docs/runbooks/{exam-outage,
   payment-gateway-failure,bulk-upload-stuck,proctor-ingestion-lag,database-failure,redis-failure,
   queue-backlog,high-api-latency,certificate-expiry}.md` each with Purpose, Symptoms, Severity, Detection/
   alert references (alert names from the catalog), Immediate checks, Diagnostic commands and dashboard
   links, Mitigation, Rollback/failover, Communication, Recovery validation, Escalation criteria,
   Post-incident actions, following the ticket's sections 10.1–10.4 for the four named ones;
   `docs/operations/{on-call,alert-catalog,exam-window-checklist,incident-response}.md`
   (on-call describes the process and escalation policy, with placeholders — no personal data).
   Every alert's `runbook_url` points to the matching runbook file.
10. **Reliability/validation**: the module and its poller never throw into request paths; metrics for
    the module itself (`ops_webhook_received_total{result}`, `ops_exam_window_state`,
    `ops_readiness_failed_total`); a load validation note: extend the existing observability load
    test to exercise the webhook and exam-dashboard under 1,000 concurrent connections and record
    honest results in `docs/alerting-validation.md` (with what could not be validated: real
    Alertmanager/PagerDuty delivery, `promtool` if not installed).
11. **Frontend** (existing admin portal, `exams:manage`-style RBAC via the new permissions): feature
    `src/features/operations/` (or the repo's convention): Alert dashboard (summary cards, by
    severity/status/service, history, environment + time-range filters), Alert details (links, current
    value vs threshold, history, related incident, acknowledge/status actions), Incident list/details
    (filters, owner assignment, status transitions, root cause, resolution notes, Jira key, runbook
    link, notes, follow-ups), Exam operations dashboard (auto-refresh 10 s, exam/cycle/range/environment
    filters, all Section 14 tiles and queue table, window-state banner), Monitoring readiness view
    (run now + latest results), Maintenance windows and exam-window/alert-profile settings screens.
    Services in `src/services/monitoring/` with strict parsers (pagination inside `data`), hooks, types,
    routes in the feature registry, nav entry only for permitted roles. Never render raw logs, stack
    traces, secrets or student/payment data; links open in a new tab with `rel="noopener noreferrer"`
    and only https URLs.

## Not built
Creating/configuring the actual PagerDuty/Slack/Alertmanager/Prometheus/Grafana instances, personal on-call
schedules, Jira automation (the key is stored only), SMS/phone delivery beyond what PagerDuty does, ack
from the portal back into PagerDuty (the portal records its own ack; PagerDuty remains the paging source).

## Changes during implementation

- **Webhook token is optional at startup.** `ALERT_WEBHOOK_TOKEN` (32+ characters) opens the webhook; without it the endpoint answers 404 and the application still starts in staging and production (like `METRICS_TOKEN`), so existing deployments are not broken. Alertmanager's `oes-record` receiver needs the same token. `OPS_WEBHOOK_RATE_LIMIT_PER_MINUTE` (default 240) was added.
- **Rules are generated.** `npm run alerting:generate` writes the 183 catalog rules (every alert at critical/high/warning, plus an `...Exam` variant for exam-related alerts) and `docs/operations/alert-catalog.md` from `operations.defaults.ts`; the availability and meta rules are hand-written. The evaluation duration (`for:`) is therefore fixed in the rule (the exam variant uses the exam duration): `oes_alert_for_seconds` (the minimum over the levels) is exported for dashboards but Prometheus cannot read it into `for:`. Thresholds are fully dynamic.
- **Severity bump** is done by two rule variants (`oes:exam_window:active == 0` / `== 1`), not by label rewriting; the application's `bumpSeverity` mirrors it for the records.
- **Escalation timers** (acknowledge within 5 minutes, then the secondary, then the engineering lead) are PagerDuty escalation-policy settings, documented in `docs/operations/on-call.md`; the application stores the `escalation_level` annotation of an alert when a rule or Alertmanager sets one, and records the PagerDuty URL (`pagerduty_url` annotation) on the incident. Acknowledging in the portal does not acknowledge in PagerDuty.
- **Maintenance notice.** The pre-maintenance message to the on-call team is the `MaintenanceStartingSoon` alert (driven by the gauge `oes_maintenance_starts_in_seconds`, routed to the on-call Slack channel and mailbox), not an application-sent e-mail; `notified_at` stays null. Only `scope` is used for suppression (scope `all`, or a category name); the `suppress` list of alert names is stored for the record.
- **Exam cycle.** The `exams` table has no exam cycle, so `examCycleId` of a window is null unless an administrator sets it.
- **Exam dashboard sources.** Starts, answer saves, submissions, active sessions and queue depth are read from PostgreSQL (right across instances). Latency percentiles, the 5xx rate, the request rate, the answer-save and submission failure rates and the cache hit rate come from this instance's own counters, turned into rates with snapshots at least 5 seconds apart (the first call after a start has null rates). Submission failures are 5xx on routes ending `/submit`. `proctorBacklog` counts the queues `exam.proctor-events` and `exam.snapshots` and is 0 until they exist (the queue catalog has four queues today). `workers[].lastRunAt` is null. CPU and memory are this process's; host, disk and network metrics stay in Grafana. Simultaneous requests share one in-flight computation and the answer is cached for 5 seconds.
- **Readiness checks.** `payment-service` reports whether the gateway is configured (no live probe); `object-storage` reads a missing key (a reachable store answers "not found"); `workers` uses the queue-consumer gauge of this process and is `skipped` when jobs run elsewhere; `tls-certificates` needs `OPS_TLS_HOSTS`; `cdn` needs `OPS_CDN_URL`.
- **Extra endpoint.** `GET /admin/operations/operators` lists the administrators an incident can be assigned to (id and e-mail). Reads need `operations:read` (Organization and Portal Admin), every change `operations:manage` (Portal Admin). Alerts are platform-level: an Organization Admin sees all of them.
- **Validation before authorization.** As everywhere in this API, a malformed body is answered 400 before the 401/403 of the permission check.
- **Windows stay right without jobs.** The window state is derived from the clock; the gauges are refreshed (and the windows synced) when `/metrics` is scraped, so the exam profile is on even in a process that runs no background jobs. The job (`operations-exam-windows`, every 60 s) persists state changes and starts the readiness checklist when preparation begins.
- **Label `alert_key`** is part of the stored label allow-list (it links an alert to its definition and runbook).
- **Not validated here.** `promtool check rules`, `promtool test rules`, `amtool check-config` and a real Alertmanager, PagerDuty or Slack delivery could not be run on the development machine: the rule files are structurally tested (YAML, severities, links, runbooks, routing) but the PromQL has not been executed against a Prometheus. See docs/alerting-validation.md.
