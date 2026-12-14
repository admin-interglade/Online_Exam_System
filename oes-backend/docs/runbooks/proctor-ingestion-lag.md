# Runbook: proctor ingestion lag

## Purpose
Recover proctoring event and snapshot processing when the backlog or processing delay grows,
without losing a single proctor event.

## Symptoms
- Proctor-event / snapshot queue depth rises; the oldest message age passes the threshold.
- Snapshot-processing latency increases; the worker processing rate drops.
- Proctor events or violations appear late in the admin timeline.

## Severity
P1 during an exam window (P2 outside).

## Detection and alert references
`ProctorIngestionFailureRate*`, `SnapshotProcessingBacklog*`, `QueueDepth*`, `QueueOldestAge*`,
`QueueConsumers*` (queues `exam.proctor-events`, `exam.snapshots` where configured),
`ObjectStorageUnavailable`, `DbConnectionWait*`.

## Immediate checks
1. Proctor queue depth and oldest message age; DLQ depth.
2. Worker count and health (`worker_health`, `queue_consumers`), CPU and memory of the workers.
3. Object storage availability and latency (snapshots are read and written there).
4. Database performance (pool waits, slow queries, locks) around `proctoring_events`.
5. Snapshot-processing failures (face analysis provider errors: `ExternalErrorRate*`).
6. Recent deployments touching proctoring.

## Diagnostic commands and links
Dashboards "Exam Operations" (proctor panels) and "Queue and Workers"; logs `queueName` filter plus the
attempt's `correlationId`; traces of a slow snapshot (storage vs analysis span).

## Mitigation
1. Scale the proctor workers (more consumers or replicas) where CPU is the limit.
2. Increase consumer concurrency **only** if the database and storage have headroom.
3. Resolve the storage or database bottleneck first (it is usually one of them).
4. Retry transient failures; move recoverable dead letters back through the approved procedure.
5. Protect critical proctor workloads from non-critical contention: pause reports, certificate
   generation and bulk uploads while the exam runs.
6. Never delete queued proctor events; a late event is better than a lost one.

## Rollback / failover
Roll back a proctoring release that raised processing time. Failing the face-analysis provider to
"no analysis" is an exam-owner decision (events still recorded, analysis skipped).

## Communication
Tell the exam owner and proctoring team that violation timelines are delayed (not lost), with an
expected catch-up time.

## Recovery validation
Queue depth and oldest message age fall to normal; snapshot processing latency is back to baseline;
the event count per attempt matches the received count (no gaps: compare `exam_proctor_event_total`
with the stored events); the DLQ is empty or understood.

## Escalation criteria
Escalate if events could be lost (storage failing writes), if the backlog will not clear before the
exam ends, or if violation-based forced submissions depend on delayed events.

## Post-incident actions
Add capacity or autoscaling for the proctor workers, tune the alert thresholds, record the incident.
