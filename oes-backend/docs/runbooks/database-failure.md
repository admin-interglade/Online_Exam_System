# Runbook: database failure

## Purpose
Restore PostgreSQL availability and performance. A database incident is the main alert: API,
worker, payment and evaluation errors are its symptoms.

## Symptoms
- `PostgreSQLUnavailable`; API 5xx and `503` on `/health/ready` (`database` unhealthy).
- Connection pool exhausted, long connection waits, lock waits, deadlocks.
- High database CPU/memory, low free storage, replication lag.

## Severity
P0 (unavailable, or exhausted pool during an exam). P1 for degraded performance.

## Detection and alert references
`PostgreSQLUnavailable`, `DbPoolUtilization*`, `DbConnectionWait*`, `DbSlowQueries*`,
`DbLockWaits*`, `DbDeadlocks*`, `DbCpuPercent*`, `DbMemoryPercent*`, `DbStoragePercent*`,
`DbReplicationLag*`.

## Immediate checks
1. Is the database reachable from an API host? Provider console status and failover state.
2. `/health/ready` and the `database` panel; pool: active, idle, waiting.
3. Long-running and blocked queries (`pg_stat_activity`), lock graph, deadlock log.
4. CPU, memory, IOPS, free storage (storage full makes the database read-only).
5. Recent migrations or deployments; a long-running migration can hold locks.
6. Replication lag and the state of the replica/failover target.

## Diagnostic commands and links
```sql
-- what is running and what is waiting
select pid, state, wait_event_type, wait_event, now() - query_start as running, left(query, 120)
from pg_stat_activity where state <> 'idle' order by running desc limit 20;
-- who blocks whom
select blocked.pid as blocked, blocking.pid as blocking, left(blocked.query, 80) as blocked_query
from pg_stat_activity blocked
join pg_stat_activity blocking on blocking.pid = any (pg_blocking_pids(blocked.pid));
```
Dashboard "OES / Database and Cache". Use the read replica/console for diagnosis during an exam.

## Mitigation
1. End a runaway blocking query (`pg_cancel_backend`, then `pg_terminate_backend` only if needed).
2. Add API/worker capacity **down**, not up, if connections are the bottleneck: too many instances
   exhaust `max_connections`; lower worker concurrency (`QUEUE_*_CONCURRENCY`) first.
3. Scale the instance class or storage through the provider (online resize where available).
4. Restore from failover: promote the replica through the provider's managed failover only.
5. Pause reports, bulk uploads and certificate generation; they compete with exam traffic.
6. Do not run manual DDL, `VACUUM FULL` or reindexing during an exam.

## Rollback / failover
Roll back an offending deployment. Roll a **migration back only outside exam windows** and only if
its `down` is reviewed. Failover/point-in-time recovery follow the provider runbook and need the
engineering lead's approval (data loss window).

## Communication
Incident channel updates every 15 minutes; exam owner told about any expected data-loss window
(RPO) before a restore or failover is performed.

## Recovery validation
`/health/ready` healthy on every instance; pool utilization normal; no blocked queries; answer
save, submit and evaluation work end to end; queue depth drains; replication caught up; alerts clear.

## Escalation criteria
Escalate to the engineering lead immediately for storage full, suspected corruption, failover, or
any possibility of data loss.

## Post-incident actions
Root cause and capacity plan; add the missed index or fix the slow query; review pool settings and
alert thresholds; test the failover procedure.
