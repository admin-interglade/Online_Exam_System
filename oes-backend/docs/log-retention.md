# Log retention and archival policy

Status: **proposed**. The periods below are engineering proposals; the legal owner must confirm the
audit, payment and exam-evidence rows before go-live (see "Sign-off"). The application enforces
only what is listed under "What the application deletes"; everything else is a policy for the
external log platform and the database operators.

Related: [observability.md](observability.md), [ops/logging/README.md](../ops/logging/README.md),
[admin-support-api.md](admin-support-api.md) (decision 9), [security.md](security.md).

## The categories

| Category                               | Where it lives                                        | Hot (searchable)                                                              | Archive (cheap, restore on request) | Delete after | Access                                                   |
| -------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------- | ------------ | -------------------------------------------------------- |
| Application logs                       | Log platform (stdout JSON)                            | 30 days                                                                       | 90 days                             | 120 days     | Engineering and operations roles                         |
| Security and authentication            | `login_events`, `auth_sessions`, log platform         | 90 days                                                                       | 9 months                            | 12 months    | Security, support (through the support lookup), auditors |
| Audit trail                            | `audit_events` (append-only) + immutable bucket       | Whole period                                                                  | Whole period                        | ≥ 7 years    | Designated auditors and administrators                   |
| Payments                               | `payments`, `payment_*`, receipts                     | Whole period                                                                  | Whole period                        | 7 years      | Finance, auditors                                        |
| Exam and proctoring operational events | `proctoring_events`, `exam_*` tables                  | 12 months                                                                     | -                                   | 12 months    | Proctoring reviewers, support                            |
| Proctoring snapshots (images)          | Object storage, `proctoring_snapshots`                | Per organization setting `proctoring.retention` (existing, `retention_until`) | -                                   | Per setting  | Proctoring reviewers                                     |
| Queue and housekeeping                 | `outbox_events`, `queue_*`, idempotency, OTP attempts | 14-90 days                                                                    | -                                   | See below    | Operations                                               |
| Metrics                                | Prometheus / long-term store                          | 15 days raw                                                                   | 13 months downsampled               | 13 months    | Engineering and operations                               |
| Traces                                 | Tracing backend                                       | 7 days                                                                        | -                                   | 7 days       | Engineering and operations                               |
| Error events                           | Sentry                                                | 90 days                                                                       | -                                   | 90 days      | Engineering                                              |

Rules that apply to every category:

- **Student-related operational information is visible only to authorized personnel** (the support
  lookup's roles, auditors, engineering/operations through the platform's RBAC). No log carries
  passwords, OTPs, tokens, answers, question text, card data or snapshots (OES-115 sanitizer).
- **Archived data is not searchable by default.** Restoring it needs a ticket and an approver, and the
  restore is itself logged.
- **A legal hold overrides every period.** Pause deletion for the affected category and tell the
  application operator to keep `RETENTION_ENABLED=false` (see below).
- Retention is **per category, not per student**: deleting a student's data on request is a
  separate process (student-management), never a log purge.

## Where each period is enforced

| Store                                     | How                                                                                                                            | Files                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| OpenSearch / Elasticsearch                | Index State Management policy: hot, warm (archive), delete                                                                     | [ops/logging/retention/opensearch-ism-policy.json](../ops/logging/retention/opensearch-ism-policy.json) |
| Grafana Loki                              | Compactor retention with per-stream overrides                                                                                  | [ops/logging/retention/loki-retention.yaml](../ops/logging/retention/loki-retention.yaml)               |
| AWS CloudWatch Logs                       | Log-group retention in days, then a subscription to S3 for the archive                                                         | [ops/logging/retention/cloudwatch-retention.sh](../ops/logging/retention/cloudwatch-retention.sh)       |
| PostgreSQL housekeeping tables            | The application's retention job (below)                                                                                        | `src/modules/log-retention`                                                                             |
| PostgreSQL audit, payments, exam evidence | **Not deleted by the application.** Append-only tables stay; archival/partitioning is a DBA task under the legal period        | -                                                                                                       |
| Proctoring images and events              | The existing proctoring retention job (`purgeExpiredMonitoringEvidence`, `retention_until`)                                    | `src/modules/exam-monitoring`                                                                           |
| Queue messages, outbox, dead letters      | The queue monitor (`outbox_events` published after 7 days, `queue_processed_messages` after 14, handled dead letters after 90) | `src/queue/queue.monitor.ts`                                                                            |

## What the application deletes

The retention job (`log-retention`, [src/modules/log-retention](../src/modules/log-retention)) is the
**only** new deleter, and it has three guards:

1. **Off by default.** `RETENTION_ENABLED=false`. Nothing runs until an operator turns it on.
2. **Dry run by default.** With `RETENTION_ENABLED=true` and `RETENTION_DRY_RUN=true` (the default) it
   only counts what it would delete and records that in `retention_runs`. Review the counts for a
   few days, then set `RETENTION_DRY_RUN=false`.
3. **An allow-list in code**, `RETENTION_TABLES`, that no setting can extend:

| Table                         | Deleted when                                                     | Default  | Floor |
| ----------------------------- | ---------------------------------------------------------------- | -------- | ----- |
| `exam_submission_idempotency` | `created_at` older than the period (the submission itself stays) | 90 days  | 14    |
| `otp_verification_attempts`   | `attempted_at` older than the period (never holds a code)        | 90 days  | 30    |
| `auth_sessions`               | `coalesce(revoked_at, expires_at)` older than the period         | 365 days | 90    |
| `login_events`                | `created_at` older than the period                               | 365 days | 90    |

It never touches `audit_events` (append-only by trigger), payments, exams, attempts, answers,
submissions, results, certificates, proctoring evidence or any user data. `RETENTION_OVERRIDES`
(for example `{"login_events":400}`) can change a period but not go below its floor, and an unknown
table makes the process refuse to start.

How it runs: every `RETENTION_INTERVAL_HOURS` (6), table by table, deleting `RETENTION_BATCH_SIZE`
(1000) rows at a time with `for update skip locked` inside a shared time budget
(`RETENTION_RUN_BUDGET_SECONDS`, 20), so it cannot hold long locks or starve requests. A table it
could not finish waits for the next sweep. Every table of every sweep writes a `retention_runs` row
(table, days, cutoff, matched, deleted, dry run, start, finish, error), and a sweep that found
something writes the audit event `retention.sweep.completed`. A failure in one table is recorded and
does not stop the others.

Operating it:

```sql
-- what the last sweeps did
select table_name, retention_days, matched, deleted, dry_run, error, started_at
from retention_runs order by started_at desc limit 20;
```

## Sign-off (to be completed before production)

| Item                                                    | Owner            | Decision |
| ------------------------------------------------------- | ---------------- | -------- |
| Audit retention (7 years proposed) and storage          | Legal / Security |          |
| Payment records retention (7 years proposed)            | Finance / Legal  |          |
| Exam and proctoring operational events (12 months)      | Product / Legal  |          |
| Security log retention (12 months)                      | Security         |          |
| Who may restore archived logs, and the approval process | Security         |          |
