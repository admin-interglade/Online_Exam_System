# Runbook: high API latency

## Purpose
Find and reduce the cause of slow API responses before they turn into timeouts and failed exams.

## Symptoms
- p95/p99 latency above the threshold; timeouts; the browser shows slow question loads or saves.
- CPU or memory saturation on API instances; event-loop lag; pool waits.

## Severity
P1 during an exam window (stricter exam thresholds apply), otherwise P2.

## Detection and alert references
`ApiP95Latency*`, `ApiP99Latency*`, `ApiTimeoutRate*`, `Api5xxRate*`, `CpuPercent*`,
`MemoryPercent*`, `DiskPercent*`, `NetworkErrorRate*`, `DbConnectionWait*`, `DbSlowQueries*`,
`RedisLatencyP95*`, `ExternalLatency*`.

## Immediate checks
1. Which route? Dashboard "API Performance" (slowest routes); is it all routes or one?
2. Recent deployment or config change; traffic spike (login or submission burst)?
3. Dependencies: database pool waits and slow queries, Redis latency/hit rate, external providers.
4. Host saturation: CPU, memory, GC pauses, event-loop lag; disk full; network errors.
5. A trace of a slow request: which span dominates (SQL, cache, provider, our code)?

## Diagnostic commands and links
Grafana "API Performance", "Database and Cache", "Infrastructure"; trace search for slow requests
(`oes.slow_request`); logs `durationMs` over the threshold for the route template.

## Mitigation
1. Scale API instances (and workers separately) when CPU-bound and the database has headroom.
2. Fix the slow dependency: add/rewarm cache, kill a runaway query, raise provider timeouts only
   with circuit breakers in place.
3. Shed load: pause reports, bulk imports and certificate generation.
4. Roll back a slow release.
5. If a mass submission is the cause, accept a short peak if queues drain; otherwise scale workers.

## Rollback / failover
Roll back the release; avoid configuration changes under load without a second pair of eyes.

## Communication
Incident channel; if an exam is running tell the exam owner when p95 is over the exam threshold.

## Recovery validation
p95/p99 back under the exam-window thresholds for 15 minutes; no timeouts; saturation metrics
normal; question load and answer save feel normal for a test student.

## Escalation criteria
Escalate when latency persists above the critical threshold for 15 minutes in an exam window or
timeouts start failing answer saves/submissions (then follow [exam-outage](exam-outage.md)).

## Post-incident actions
Capacity plan, autoscaling policy, query/index fixes, tighten or relax alert thresholds in the admin
portal (no deployment needed).
