# Runbook: exam outage

## Purpose
Restore exam availability when students cannot start, answer, resume or submit. The outage of a
running exam is the highest-impact incident OES has: act first on availability, then investigate.

## Symptoms
- Students cannot start an exam, or the question paper does not load.
- Answer saves fail or are slow; the browser keeps answers locally and shows "not synced".
- Exam submissions fail.
- API 5xx errors rise; active exam sessions drop unexpectedly.
- The Exam operations dashboard shows red tiles (admin portal: Operations → Exam operations).

## Severity
P0 while an exam is running (or starts within the hour). P1 outside an exam window.

## Detection and alert references
`ExamApiUnavailable`, `Api5xxRate*`, `ExamStartFailureRate*`, `ExamPaperLoadFailureRate*`,
`ExamAnswerSaveFailureRate*`, `ExamSubmissionFailureRate*`, `ExamAutoSubmissionFailureRate*`,
`ActiveSessionsDrop*`, `ContainerRestarts*`, `ApiMetricsDown` (see
[alert catalog](../operations/alert-catalog.md)). If `PostgreSQLUnavailable` or `RedisUnavailable`
is firing, follow [database-failure](database-failure.md) or [redis-failure](redis-failure.md): they
are the main alert and this outage is its symptom.

## Immediate checks (first 5 minutes)
1. Acknowledge the page and open an incident (portal: Operations → Incidents → New, or it was
   created for you from the alert). Announce it in the incident channel.
2. **Recent deployment?** A release in the last 60 minutes is the first suspect (see Rollback).
3. `GET /health/ready` of an API instance: `database`, `redis` and `queue` must be `healthy`.
   `GET /health/live` only proves the process runs.
4. Exam operations dashboard: active sessions, starts/min, answer-save failure rate, submission
   failure rate, p95/p99, 5xx rate.
5. PostgreSQL: connection pool saturation (`db_connections_active`, `db_pool_waiting`), locks, CPU.
6. Redis: up, memory, evictions (the API works without it, slower).
7. Queue depth and oldest message age (`exam.evaluation`, `notifications`, `reports`, `bulk.uploads`).
8. CDN and object storage probes (`CdnUnavailable`, `ObjectStorageUnavailable`).
9. Error tracking: the newest issue by release, and its trace/log links.

## Diagnostic commands and links
- Dashboards: Grafana "OES / API Performance", "Exam Operations", "Database and Cache".
- Logs: search `correlationId` or `traceId` from the alert / error issue; filter `level:ERROR`.
- Traces: open the trace of a failing request: the slow span is the culprit.
- Health: `curl -fsS https://<api>/health/ready` (no credentials needed).
- Instances: restart counts and OOM kills in the infrastructure dashboard.

## Mitigation
1. **Roll back the latest deployment** if it is the likely cause (do not wait for a root cause).
2. Scale API instances or workers (CPU/pool saturation) and raise the database pool only if the
   database has headroom (see [high-api-latency](high-api-latency.md)).
3. Restore database connectivity, restart queue consumers (see [queue-backlog](queue-backlog.md)).
4. Pause non-critical workloads: reports, bulk uploads and certificate generation can wait.
5. **Never** edit attempt, answer or result rows by hand to "fix" a student.
6. If the outage exceeds the answer-queue tolerance, coordinate a **controlled exam extension**
   with the exam owner (the server timer is authoritative; extend `expires_at` through the approved
   admin procedure only, audited).

## Rollback / failover
Roll back to the previous release image/tag through the deployment pipeline. Database migrations of
the bad release are forward-compatible by policy: do not roll a migration back during an exam.
Fail over the database or cache only through the provider's managed failover.

## Communication
- Incident channel: severity, impact, owner, next update time (every 15 min during an exam).
- Exam owner and school liaison: a plain-language status and, if needed, the extension decision.
- Students: through the notification centre/banner only after the exam owner approves the text.

## Recovery validation
Run through, with a test student if possible: sign in → start → question paper loads → answer
saves and syncs after a short offline spell → resume in a second tab → submit → receipt → the
evaluation queue drains. The Exam operations dashboard shows failure rates at ~0 and p95 normal,
and no alert for the incident remains firing.

## Escalation criteria
Escalate to the secondary on-call after 5 minutes without acknowledgement or 15 minutes without
a mitigation; to the engineering lead if the exam would be affected beyond its window or student
data may be at risk.

## Post-incident actions
Record root cause, resolution notes and follow-ups in the incident (portal); link the Jira issue;
review the alert thresholds that were late or noisy; hold a blameless review within 3 working days.
