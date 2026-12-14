# Runbook: queue backlog

## Purpose
Clear a growing message-queue backlog (evaluation, notifications, bulk uploads, reports and any
configured proctor queues) without duplicating or losing work.

## Symptoms
- Queue depth and/or the oldest message age keep rising; retry rate up; dead letters growing.
- Results are slow to appear, emails late, imports and reports delayed.
- Consumers missing (`queue_consumers` is 0) or failing.

## Severity
P1 for `exam.evaluation` and proctor queues during/after an exam; P2 for notifications and reports;
P3 for a short, draining backlog.

## Detection and alert references
`QueueDepth*`, `QueueOldestAge*`, `QueueRetryRate*`, `QueueDlqDepth*`, `QueueConsumers*`,
`EvaluationBacklog*`, `SnapshotProcessingBacklog*`, `NotificationProviderUnavailable`.

## Immediate checks
1. Which queue? Depth by state (ready, delayed, in-flight), oldest age, consumers, DLQ.
2. Are consumers running? Worker process/pod health, CPU and memory, `worker_health`.
3. Why do messages fail? Last errors per `queueName` in the logs/error tracker; provider or
   database errors (`ExternalErrorRate*`, `DbPoolUtilization*`).
4. Is it a burst (mass submission) or a stall? A burst drains by itself; a stall does not.
5. Outbox: are events piling up unpublished (`oes_queue_outbox_*`/relay lag)?

## Diagnostic commands and links
Dashboard "Queue and Workers"; logs filtered by `queueName`, `messageId`, `jobId`, `retryCount`;
traces linked from the producing request (`traceparent` travels in the message).

## Mitigation
1. Restart or scale consumers (`QUEUE_*_CONCURRENCY`, more worker replicas); keep the sum of
   concurrencies below `DATABASE_POOL_MAX`.
2. Fix the failing dependency (provider, database lock, storage) so retries succeed.
3. Retry recoverable messages: move dead letters back to the queue through the queue's approved
   procedure; every handler is idempotent (job keys), so a retry never double-processes.
4. Defer low-priority queues (reports) so evaluation gets the capacity.
5. Never delete messages or edit job rows to "make it go away".

## Rollback / failover
Roll back a release that changed a handler. Switch the broker provider only as documented in the
message-queue docs.

## Communication
Tell the owners of the affected workflow (results team, support) the expected clearing time.

## Recovery validation
Depth and oldest age fall to normal; the DLQ is empty or triaged; consumers stable; a test
submission is evaluated and its notification sent; `queue_published_total` ≈ `queue_consumed_total`.

## Escalation criteria
Escalate if the evaluation backlog will delay result publication, or the DLQ keeps growing after
the dependency is healthy.

## Post-incident actions
Autoscaling or concurrency changes, alert thresholds per queue, add handler tests for the failure shape.
