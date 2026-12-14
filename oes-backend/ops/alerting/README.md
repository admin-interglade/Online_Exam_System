# Alerting, on-call and incident response (ops/alerting)

Configuration for alerting on the OES metrics of OES-116 (docs/alerting-operations-api.md). **Nothing
here is applied by the application or by a script**: review the files and deploy them with your
Prometheus, Alertmanager, blackbox exporter and PagerDuty. No new monitoring vendor is introduced
(Prometheus + Alertmanager + Grafana, PagerDuty as the approved on-call platform, Slack and e-mail).

## Layout
| Path | What |
| --- | --- |
| `rules/thresholds.yml` | Recording rules: `oes:exam_window:active`, `oes:alert_threshold:effective` (the threshold in force) |
| `rules/*.yml` (api, exam-operations, queues-workers, payments, database, redis, infrastructure, certificates, external-services) | **Generated** alert rules: every alert at three levels (`npm run alerting:generate`) |
| `rules/availability.yml` | Main availability alerts (database, Redis, API, payments, CDN, node); each inhibits its symptoms |
| `rules/meta.yml` | Alerts about the alerting, the exam-window calendar and maintenance (`MaintenanceActive`) |
| `alertmanager.yml` | Routing by severity, grouping, deduplication, inhibition, maintenance, receivers |
| `links.yml` | The links every alert carries (dashboard, logs, traces, error issue, runbook) |
| `blackbox.yml` | TLS certificate expiry and CDN probes |
| `prometheus-rules.yml` | `rule_files` and Alertmanager target to add to `prometheus.yml` |
| `tests/*.yml` | `promtool test rules` unit tests |

## How thresholds work (no deployment to change them)
The API reads thresholds from the table `ops_alert_profiles` (defaults are in
`src/modules/operations/operations.defaults.ts`) and exports them as
`oes_alert_threshold{alert,level,mode}` with the mode flag `oes_exam_window_active`. The recording
rule `oes:alert_threshold:effective` picks the **exam** value while an exam window is on, else the
**normal** value, and every alert compares its measurement with it. Edit thresholds in the admin portal
(Operations → Settings) or `PUT /api/v1/admin/operations/alert-profiles`; Prometheus sees the change
at its next scrape (within 15–30 s). The evaluation duration (`for:`) is baked into the generated
rule (the exam variant uses the exam duration); `oes_alert_for_seconds` is exported for dashboards.
Regenerate the rules after changing the defaults or the base URLs:

```
GRAFANA_BASE_URL=... LOGS_BASE_URL=... TRACE_BASE_URL=... SENTRY_BASE_URL=... RUNBOOK_BASE_URL=... \
  npm run alerting:generate
```

## Severity and routing
P0/P1 page through PagerDuty (and Slack), P2 goes to Slack and a team mailbox, P3 to a Slack notice.
Exam-related alerts exist in a **normal** variant and an **exam** variant (`exam_mode="true"`, one
severity higher, evaluated only while a window is on). A critical level inhibits the high and warning
level of the same alert. Escalation (acknowledge within 5 minutes → secondary → engineering lead) is a
PagerDuty escalation policy; see `docs/operations/on-call.md`.

## Deduplication, inhibition, maintenance
- Grouping: `alertname, service, environment` (one message per problem, not per instance).
- Inhibition: PostgreSQLUnavailable → api/exam/payment/queue/database alerts; RedisUnavailable → redis;
  ExamApiUnavailable → api/exam; PaymentGatewayUnavailable → payment/external; NodeDown → host alerts.
- Maintenance: plan a window in the portal (or `POST /api/v1/admin/operations/maintenance-windows`). The
  API exposes `oes_maintenance_active{scope}`; the `MaintenanceActive` alert inhibits the alerts of the
  scope (scope `all` = everything) **except** alerts labelled `security="true"` or
  `availability="critical"`. The on-call team gets a notice 30 minutes before (`MaintenanceStartingSoon`),
  and alerting returns to normal when the window ends. For fixed recurring windows use a
  `time_intervals` mute in `alertmanager.yml`, but keep critical availability/security routes outside it.

## Prerequisites outside the application
- Prometheus scraping each API instance's `/metrics` with the bearer token (OES-116) as job `oes-api`.
- node_exporter (labels `role="database"` for database hosts), kube-state-metrics and cAdvisor for
  containers, postgres_exporter (`pg_up`, `pg_replication_lag_seconds`), redis_exporter
  (`redis_up`, `redis_memory_max_bytes`), blackbox_exporter for TLS and the CDN, and the cloud
  provider's storage metrics (`aws_s3_bucket_size_bytes`). Replace metric names if your stack differs;
  the alert catalog (`docs/operations/alert-catalog.md`) lists every alert and where it is defined.
- The Alertmanager receiver `oes-record` posts to `POST /api/v1/operations/alertmanager-webhook` with
  `Authorization: Bearer <ALERT_WEBHOOK_TOKEN>`; the same token is configured on the API.

## Access control, retention, secrets
- Production dashboards, logs and error tracking are restricted by RBAC at the platform; the portal
  screens need `operations:read` / `operations:manage` (see docs/rbac.md).
- Retention of alert history: OES keeps alert and incident rows indefinitely (they hold no student
  data); set the Prometheus/Alertmanager retention by policy (suggested: metrics 15–30 days hot,
  alert history 1 year).
- Secrets (PagerDuty routing keys, Slack webhooks, SMTP password, webhook token) are mounted as files;
  none is committed.

## Validation
`npm test` runs a structural test over these files (YAML parses, every catalog alert has all three
levels, every alert has severity, links and an existing runbook). `promtool check rules` and
`promtool test rules tests/*.yml` (also `amtool check-config alertmanager.yml`) must be run where the
binaries are installed: they were **not** available when these files were written, so the PromQL has
been reviewed but not executed against a Prometheus. Do a controlled test: temporarily lower one
threshold in the admin portal and confirm the alert fires, notifies, appears in OES and clears.

## Troubleshooting
- No alerts at all: check `AlertThresholdsMissing` or `absent(oes_alert_threshold)`; the API must reach
  its database and `/metrics` must be scraped.
- Alert fires but nothing appears in the portal: `AlertWebhookRejected` / `ops_webhook_received_total`;
  check the bearer token and that `ALERT_WEBHOOK_TOKEN` is set (without it the webhook answers 404).
- Too many notifications: check grouping labels, that the critical/high/warning inhibition works, and
  that the provider-level alert (availability.yml) fires so its symptoms are inhibited.
