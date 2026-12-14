# Exam-window checklist

While an exam is scheduled OES switches to the **exam alert profile**: stricter latency and error
thresholds, exam-related alerts one severity higher, and the Exam operations dashboard as the primary
view. The window runs from `prep` minutes before the exam (default 60), through the exam, to a grace
period after it (default 30). It follows the exam's published start and end automatically and can be
adjusted per exam (portal: Operations → Exam windows, or `PUT /api/v1/admin/operations/exam-windows/:examId`).

## Timeline
| When | What happens |
| --- | --- |
| Exam published | A window is created (state `SCHEDULED`) |
| Start − prep | `PREPARING`: exam profile on, the readiness checklist runs and is stored |
| Exam start | `ACTIVE` |
| Exam end | `GRACE` (late submissions, evaluation backlog) |
| End + grace | `DONE`: normal profile restored |

## 24 hours before
- [ ] Run the readiness checklist (Operations → Monitoring readiness → Run now) and fix every `fail`.
- [ ] On-call primary and secondary named in PagerDuty for the window; engineering lead reachable.
- [ ] No maintenance or deployment planned in the window (freeze); if unavoidable, plan a maintenance window.
- [ ] TLS certificates have more than 30 days left; CDN and object storage probes green.
- [ ] Capacity: API/worker replicas sized for the registered students; database connections vs
      `DATABASE_POOL_MAX × instances`; queue consumer capacity for the mass submission.
- [ ] Exam paper cache pre-warm configured and succeeded.
- [ ] Payment gateway and notification providers healthy (if payments or notifications are in scope).

## During the exam
- [ ] One person watches the Exam operations dashboard (active sessions, starts/min, answer saves,
      submissions, failure rates, p95/p99, queues, evaluation and proctor backlog, DB and Redis, workers).
- [ ] Alerts acknowledged within the policy; an incident is open for every P0/P1.
- [ ] Incident updates every 15 minutes; exam-extension decisions only by the exam owner.

## After the exam
- [ ] Mass submission drained; evaluation backlog cleared; DLQ empty or triaged.
- [ ] Close or document incidents; record root causes and follow-ups.
- [ ] Window returns to `DONE` and the normal profile.

## Readiness checks
API, PostgreSQL, Redis, queue, workers, object storage, CDN (if `OPS_CDN_URL`), payment service,
notification service, TLS certificates (`OPS_TLS_HOSTS`) and capacity (memory, database pool).
Each check has a 3-second timeout and a safe message: no connection strings or internal addresses.
