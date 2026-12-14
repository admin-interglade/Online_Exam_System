# Runbook: bulk upload stuck

## Purpose
Unstick bulk student/result imports that stay in `PROCESSING` without creating duplicates.

## Symptoms
- An upload remains in `PROCESSING` or `VALIDATING` for longer than expected.
- `bulk.uploads` queue depth or oldest message age grows; import workers fail.
- Excel validation never completes; the school sees no progress.

## Severity
P2 (P1 if a result or registration deadline depends on it).

## Detection and alert references
`QueueDepth*`, `QueueOldestAge*`, `QueueRetryRate*`, `QueueDlqDepth*`, `QueueConsumers*` for queue
`bulk.uploads`; `ExternalErrorRate*` (storage); `DbLockWaits*`.

## Immediate checks
1. The bulk upload record: status, row counts, created time, uploader (admin portal → Uploads).
2. The file exists in object storage and is readable (`ObjectStorageUnavailable`?).
3. `bulk.uploads` queue: depth, oldest age, in-flight, retries, **dead letters**.
4. Worker status: consumers running (`queue_consumers{queue="bulk.uploads"}`), CPU/memory.
5. Database locks/errors around the import (long transactions, deadlocks).
6. Retry count of the message and the last error in the logs (`queueName`, `messageId`, `jobId`).

## Diagnostic commands and links
- Dashboard "Queue and Workers". Logs: `queueName:bulk.uploads` plus the `correlationId` of the upload request.
- Dead letters: admin portal → Operations → Queues (or the dead-letter API of the queue module).

## Mitigation
1. If the worker is down or starved, restart or scale it **only if no job is mid-write** (jobs are
   idempotent; a restart re-delivers the message after the ack timeout).
2. Retry recoverable messages through the approved dead-letter procedure
   (move back to the queue; never edit the job rows).
3. Preserve idempotency: re-processing never creates duplicate students or results (unique keys on
   student/exam; the import records its id).
4. If the file itself is bad, mark the upload failed through the admin action and ask the school
   to correct and re-upload.
5. If a database lock blocks it, find and end the blocking transaction (DBA procedure).

## Rollback / failover
Roll back a release that changed the import code. Do not delete partially created records by hand:
use the import's own undo/failed handling.

## Communication
Tell the uploader and school admin the expected completion time or the corrective step.

## Recovery validation
The upload reaches a terminal status; file processed, rows validated, valid rows committed, invalid
rows reported with row-level errors, **no duplicates** (spot-check counts vs the file), queue depth
and oldest age back to normal, DLQ empty or accounted for.

## Escalation criteria
Escalate if results/registrations may be incomplete near a deadline, or if duplicates are found.

## Post-incident actions
Add the failing input shape to the import tests, adjust queue alert thresholds, record the incident.
