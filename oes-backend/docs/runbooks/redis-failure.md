# Runbook: Redis failure

## Purpose
Handle a cache outage or degradation. Redis is a performance layer only: PostgreSQL stays the
source of truth and the API keeps working, slower. The risk is the database load that follows.

## Symptoms
- `RedisUnavailable`; connection errors in the logs; cache latency up; hit rate down.
- Memory near the limit or evictions; PostgreSQL load and API latency rise as reads fall back.

## Severity
P1 during an exam window, otherwise P2.

## Detection and alert references
`RedisUnavailable`, `RedisMemoryPercent*`, `RedisHitRate*`, `RedisEvictions*`, `RedisLatencyP95*`,
`RedisConnectionFailures*`, `DbPoolUtilization*` (the knock-on effect).

## Immediate checks
1. Redis availability and failover status in the provider console; `redis_up`.
2. Memory used vs max, eviction policy and evictions, connected clients.
3. Cache circuit breaker state in the logs (the app opens a breaker and bypasses the cache).
4. Database pool utilization and API p95: is the fallback traffic hurting?
5. Exam paper pre-warm cache (`exam-paper-cache`): are papers served from the database?

## Diagnostic commands and links
Dashboard "OES / Database and Cache" (hit/miss, p95, memory). `redis-cli INFO memory`/`INFO stats`
through the provider's allowed access path.

## Mitigation
1. If the cache is down, **do nothing risky**: the API already bypasses it. Watch the database.
2. Reduce database pressure: scale the API cautiously, pause reports and bulk work.
3. If memory is full, raise the instance size or fix the offending key growth; do not `FLUSHALL`
   during an exam (a cold cache stampedes the database).
4. After recovery let the pre-warm job rebuild exam papers before more students start.
5. Use the provider's managed failover for node failures.

## Rollback / failover
Managed failover only. If a release changed cache behaviour, roll it back.

## Communication
Short note in the incident channel; the exam owner only needs to know if API latency is affected.

## Recovery validation
`redis_up` is 1, hit rate returns to baseline, cache latency p95 normal, the circuit breaker closed,
database pool and API p95 back to normal.

## Escalation criteria
Escalate if PostgreSQL saturates because of the fallback (then it is a database incident) or if
the failover does not complete.

## Post-incident actions
Review memory sizing and TTL policy, cache-miss storm protection, and the alert thresholds.
