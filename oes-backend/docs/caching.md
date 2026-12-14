# Distributed cache (Redis)

How the backend uses Redis to keep exam traffic fast and PostgreSQL load low, and what happens
when Redis is slow or down. Decision record: [ADR 0023](adr/0023-redis-distributed-cache.md).

**The one rule:** Redis is a performance layer. PostgreSQL is the source of truth for every
cached value. Nothing is ever written only to Redis, and every read has a path that works
without Redis.

## 1. Architecture

```
  API instance 1 … N  (stateless Node.js / Express)
        │
   CacheService  (src/common/cache: keys, TTLs, JSON, breaker, metrics)
        │
   Redis (ElastiCache, private subnet, TLS + AUTH)   ← copies only
        │ miss / failure
   PostgreSQL  ← source of truth (exam_paper_snapshots, exams, results, system_settings …)
```

- Every instance talks to the same Redis. No module keeps shared data in process memory (the
  only in-process state is the "load in flight" map that collapses identical concurrent misses
  inside one instance).
- Business modules never call Redis. They call `deps.cache` (`CacheService`), which owns
  serialization, TTLs, failure handling and metrics.
- `REDIS_URL` unset = cache disabled: every call goes to PostgreSQL, nothing fails. Local
  development and the test suite run this way unless a test injects a fake store.

## 2. Configuration

| Variable                              | Default | Meaning                                                                |
| ------------------------------------- | ------- | ---------------------------------------------------------------------- |
| `REDIS_URL`                           | unset   | `redis://` or `rediss://` URL with credentials. Secret. Unset = disabled |
| `REDIS_CLUSTER`                       | `false` | ElastiCache cluster mode (the URL is a seed node)                      |
| `REDIS_KEY_PREFIX`                    | `oes:`  | Prepended to every key (`oes-staging:`, `oes-prod:`)                   |
| `REDIS_CONNECT_TIMEOUT_MS`            | 2000    | Connection timeout                                                     |
| `REDIS_COMMAND_TIMEOUT_MS`            | 250     | Per-command timeout; a slow Redis becomes a miss, not a slow request   |
| `CACHE_BREAKER_FAILURE_THRESHOLD`     | 5       | Consecutive failures that open the circuit                             |
| `CACHE_BREAKER_OPEN_MS`               | 10000   | How long Redis is skipped before one trial call                        |
| `CACHE_TTL_JITTER_PERCENT`            | 10      | Random TTL reduction so keys written together do not expire together   |
| `CACHE_TTL_EXAM_CONFIG_SECONDS`       | 900     | Exam configuration                                                     |
| `CACHE_TTL_EXAM_PAPER_BUFFER_SECONDS` | 1800    | Added after the exam/attempt end to a paper's TTL                      |
| `CACHE_TTL_LEADERBOARD_SECONDS`       | 300     | Leaderboard summary                                                    |
| `CACHE_TTL_DASHBOARD_SECONDS`         | 120     | Dashboard widgets (allowed 30–900)                                     |
| `CACHE_TTL_CONFIG_SECONDS`            | 300     | Tenant settings                                                        |
| `CACHE_PREWARM_ENABLED`               | `true`  | Run the paper pre-warm worker on this instance (needs `JOBS_ENABLED`)  |
| `CACHE_PREWARM_LEAD_MINUTES`          | 60      | How long before an exam starts its papers are prepared                 |
| `CACHE_PREWARM_MAX_ATTEMPTS`          | 5       | Attempts of a run that does not reach READY                            |
| `CACHE_PREWARM_BATCH_SIZE`            | 100     | Student papers written per transaction                                 |
| `INTERNAL_HEALTH_TOKEN`               | unset   | Secret for `GET /health/redis`                                         |

In staging and production the process refuses to start when `REDIS_URL` is set without
`rediss://` or without credentials. All TTLs are starting values: confirm them in load tests.

## 3. CacheService

```ts
const config = await deps.cache.getOrSet(
  CacheKeys.examConfig(exam.id, exam.config_version), // exam:{id}:config:v{n}
  () => repository.templateOf(exam.template_version_id),
  { ttlSeconds: ttl.examConfig, lock: true },
);
```

| Method                                   | Behaviour                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------- |
| `get(key, { parse? })`                   | Value or `undefined` (miss, unreadable entry, or Redis failure)              |
| `set(key, value, ttlSeconds)`            | `true` when stored. A TTL is mandatory                                       |
| `delete(...keys)`                        | Invalidation. `false` when Redis could not be reached (logged, counted)      |
| `exists(key)` / `countExisting(keys)`    | Presence checks (pre-warm validation)                                        |
| `getOrSet(key, loader, ttl \| options)`  | Cache-aside. Loader errors propagate and are never cached                    |
| `getMany` / `setMany`                    | One round trip for many keys                                                 |
| `deleteByPattern(pattern)`               | SCAN + UNLINK inside one namespace with at least one literal id. Never `KEYS` |
| `healthCheck()`                          | `{ status: healthy \| unhealthy \| disabled, latencyMs }`                     |
| `statsSnapshot()`                        | This instance's hit/miss/error counters per category                         |

`getOrSet` options: `lock` (cross-instance stampede lock, see §9), `parse` (validate a cached
value; a failing value is dropped and reloaded), `shouldCache` (default: not null/undefined),
`jitter`.

Values are JSON. Cache only JSON-safe data (ISO strings, not `Date`).

## 4. Key catalog

Convention `{domain}:{entity}:{identifier}:{resource}:{version}`, built only by `CacheKeys` in
`src/common/cache/cache-keys.ts`. Keys hold UUIDs, versions and a filter hash, never personal
data. Glob characters are rejected in keys.

| Key                                                              | Category      | TTL                          | Source of truth                       | Invalidation                                                    |
| ---------------------------------------------------------------- | ------------- | ---------------------------- | ------------------------------------- | --------------------------------------------------------------- |
| `exam:{examId}:paper:v{paperVersion}`                            | `exam_paper`  | exam end + buffer            | `exam_paper_snapshots` (COMMON)       | Immutable. A new paper version means a new key; old ones expire |
| `exam:{examId}:paper:v{paperVersion}:student:{studentId}:{snapshotId}` | `exam_paper` | exam/attempt end + buffer | `exam_paper_snapshots` (STUDENT)      | Immutable, as above                                             |
| `exam:{examId}:config:v{configVersion}`                          | `exam_config` | 15 min                       | `exams` + published template version  | Versioned: any exam edit bumps `config_version`                 |
| `config:org:{orgId}:school:{schoolId\|none}:setting:{key}`        | `config`      | 5 min                        | `system_settings`                     | `config:org:{orgId}:*` after every settings write commits       |
| `leaderboard:{examId}:overall:summary`                           | `leaderboard` | 5 min                        | `results` (PUBLISHED)                 | `leaderboard:{examId}:*` after publication and ranking runs     |
| `leaderboard:snapshot:{snapshotId}:page:{filterHash}`           | `leaderboard` | 5 min                        | `leaderboard_entries` (PUBLISHED snapshot) | Immutable snapshot. `leaderboard:snapshot:{oldId}:*` when a newer snapshot is published |
| `dashboard:{scope}:{orgId}:{schoolId\|all}:{widget}:{filterHash}` | `dashboard`   | 2 min                        | dashboard queries                     | `dashboard:*:{orgId}:*` after publication and ranking runs; TTL |
| `lock:{key}`                                                     | `lock`        | 5 s                          | none                                  | Released by its owner (compare-and-delete)                      |

The student paper key carries the snapshot id as well as the student id because a student can
hold more than one paper over successive attempts at the same paper version.

`config_version` and `paper_version` live on `exams` and are moved **by database triggers**
(migration `202612170001`), never by application code, so no write path can forget them:

- `paper_version` +1 when `template_version_id`, `category_id` or `exam_level_id` changes, or a
  row of `exam_questions` is inserted, updated or deleted.
- `config_version` +1 on any other change to the exam row.

## 5. Exam papers

**Durable snapshot first.** A paper is fixed once and stored in `exam_paper_snapshots`:
question order, sections, marks (`questions`), and the student-visible content (`content`: type,
stem, options with id and text). Correctness flags, answer keys, explanations and marks never
enter `content`, so they can never reach Redis or the exam player. A trigger makes snapshots
immutable (only the one-time "consumed by attempt" link may be set).

- **COMMON**: a fixed-question exam (`exam_questions`): one paper for everyone.
- **STUDENT**: a randomized exam (template sections): one paper per student, pre-generated by
  the pre-warm worker or composed at start.

**Start** (`POST /student/exams/:examId/start`, inside the existing start transaction):
`takePaperForAttempt` uses, in order, the exam's COMMON paper, the student's pre-generated paper,
or a paper composed now (and persisted). A stored paper is used only if every question is still
eligible (active, approved, gradable) **and** was not edited after the snapshot was taken.
Otherwise it is retired and a fresh paper is composed, so a stale paper is never handed out.
The attempt stores `paper_snapshot_id`; a STUDENT paper is linked to that one attempt.

"Edited" means `questions.updated_at` is later than the snapshot (a trigger maintains it). No
module edits questions or options today. A future question editor that changes only
`question_options` must also touch the parent question's `updated_at`, or the check will not
see the edit. When a fixed-question exam's COMMON paper goes stale this way, each new attempt
gets its own fresh copy (the COMMON row cannot be replaced at the same paper version).

**Reads** (`GET /student/exam-attempts/:id/questions`): ownership and the server timer are
checked in PostgreSQL first, as before. Then the content comes from Redis, or on a miss from the
snapshot row (Redis is repopulated). Per-question state (visited, saved answer, review flag)
always comes from PostgreSQL. Because the attempt points at an immutable snapshot, a resume, a
reload, a Redis miss or a Redis outage can never produce a different paper. Attempts started
before this release (`paper_snapshot_id` null) keep reading the live question tables.

**Not cached by design:**

- **Answers.** `PUT …/answers/:questionId` writes PostgreSQL in a transaction and only then
  answers. Redis is not involved, so a Redis failure cannot lose an answer.
- **Timer and session metadata.** `expires_at`, status, the active session and the heartbeat
  are read in PostgreSQL on every exam request (the attempt row is locked for writes anyway). The
  server computes `remaining = expires_at − now`. A Redis copy would add a second authority to
  keep consistent without saving a query, so `exam:attempt:{id}:session` is intentionally not
  used. Revisit only if load tests show the attempt lookup is a bottleneck.
- **Exam row** (status, window): always read live, because the attempt deadline depends on it.

## 6. Pre-warming

Module `exam-paper-cache`, background job `exam-paper-prewarm` (runs where `JOBS_ENABLED` and
`CACHE_PREWARM_ENABLED`; any number of instances, runs are claimed with `FOR UPDATE SKIP
LOCKED` and a 5-minute lease):

1. Every 30 s, exams that are PUBLISHED, start within `CACHE_PREWARM_LEAD_MINUTES` and have not
   ended get a run for their current `paper_version` (`exam_cache_prewarm_runs`).
2. A run composes papers into PostgreSQL first: the COMMON paper, or one STUDENT paper per
   CONFIRMED registration (batches of `CACHE_PREWARM_BATCH_SIZE`, one transaction each, so a
   failure keeps what was done).
3. It copies every unconsumed paper to Redis with a TTL to exam end + buffer, then checks with
   `EXISTS` that the keys are there.
4. It records the counts (expected, generated, cached, failed, payload bytes, Redis
   `used_memory`, duration) and a status:

| Status       | Meaning                                                                     | Retried                         |
| ------------ | --------------------------------------------------------------------------- | ------------------------------- |
| `READY`      | Every expected paper is in PostgreSQL and verified in Redis                 | No                              |
| `INCOMPLETE` | `PAPERS_MISSING`, `CACHE_UNAVAILABLE` (Redis down), or `CACHE_DISABLED`     | Yes, 1, 2, 4… min (not DISABLED) |
| `FAILED`     | `EXAM_NOT_READY` (the bank cannot fill a paper), `ERROR`, `PAPER_VERSION_CHANGED` | Yes (not VERSION_CHANGED)  |

Anything but READY is **logged at error level** (`exam paper pre-warm incomplete`) and audited
(`exam-cache.prewarm.incomplete`), and READY is audited as `exam-cache.prewarm.ready`. Point a
CloudWatch metric filter and alarm at the error message (§10).

An exam is never blocked because it is not READY: the durable snapshots (or composition at start)
are the fallback. `EXAM_NOT_READY` is worth acting on, because the same students would get 409
`EXAM_NOT_READY` at start.

Known gap: a student who registers after the run reached READY has no pre-generated paper. They
get one composed at start, which works but costs a few queries.

**Admin endpoints** (Portal and Organization Admins, own organization only, 404 otherwise):

- `GET /api/v1/admin/exam-cache/exams/:examId` (`exams:read`): the latest run, e.g.
  `{ status: "READY", expectedPapers: 1000, generatedPapers: 1000, cachedPapers: 1000, … }`.
- `POST /api/v1/admin/exam-cache/exams/:examId/prewarm` (`exams:manage`): queue or retry now
  (resets the attempt count; audited `exam-cache.prewarm.requested`).
- `GET /api/v1/admin/exam-cache/stats` (`configuration:read`): this instance's counters per
  category, hit ratios, breaker state and Redis health.

There is no screen for these yet. The frontend can show them on the exam event page later.

## 7. Other categories

- **Exam configuration.** `GET /student/exams/:examId/instructions` reads the template version
  (sections, marking, navigation) through `exam:{id}:config:v{config_version}`.
- **Tenant settings.** `DbTenantSettingsProvider` caches the effective raw value per
  organization, school and key, including "not set". `SystemSettingsService` (create, update,
  delete) and `ConfigurationService.update` drop `config:org:{orgId}:*` after commit. GLOBAL
  values change only by deployment and refresh within the TTL.
- **Leaderboard.** The student dashboard's participant count (published results of the exam). No
  paged leaderboard endpoint exists yet; when one is added, use
  `leaderboard:{examId}:{scope}:{filterHash}:page:{n}` so the same invalidation pattern covers it.
- **Dashboards.** Portal Admin, School Admin and Organization Admin widgets (not the cheap
  `overview`) are cached per organization and school from the session, plus the filter hash. The
  route guard runs first. On a miss the service validates the filters, and errors are never
  cached. Figures can therefore be up to `CACHE_TTL_DASHBOARD_SECONDS` old. Publication and
  ranking clear the organization's entries at once.

## 8. Consistency rules

- Write PostgreSQL, commit, **then** invalidate. Never invalidate inside the transaction (a
  reader could repopulate the old value before the commit).
- A failed invalidation never rolls back or fails the business operation: it is logged
  (`cache invalidation failed`), counted (`invalidationFailures`), and bounded by the TTL.
- Critical exam data uses versioned or immutable keys, so a stale entry cannot be selected for a
  newer version even if an invalidation was lost.
- Never update Redis alone for business data.

## 9. Failure handling

| Situation                  | Behaviour                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| Redis unreachable at start | The instance starts; ioredis reconnects with backoff (100 ms → 5 s, jitter)                 |
| Slow command               | Fails after `REDIS_COMMAND_TIMEOUT_MS`; the read becomes a miss                             |
| Repeated failures          | Circuit opens after `CACHE_BREAKER_FAILURE_THRESHOLD`; Redis skipped for `CACHE_BREAKER_OPEN_MS`, then one trial call |
| Recovery                   | A successful trial closes the circuit; caching resumes by itself                            |
| Offline queue              | Disabled: commands are never queued during an outage                                       |
| Corrupt or old-format entry | Dropped and reloaded from PostgreSQL                                                       |
| Readiness                  | `redis` is a **non-critical** check: `/health/ready` reports `degraded`, the instance stays in rotation |

**Stampede protection:** in-process single flight on every `getOrSet`. With `lock: true` (COMMON
papers, exam config, leaderboard, dashboards) one instance loads a missing key while the others
wait up to about 300 ms for its value, then load anyway so a dead lock holder cannot block them.
Also TTL jitter and pre-warming.

**PostgreSQL during a Redis outage:** every cached read falls back to the database. The exam
paths stay cheap (snapshot by primary key; config by primary key), but dashboards run their full
aggregates. Load-test the outage case (§12) before an exam day; the database pool bound
(`DATABASE_POOL_MAX` × instances) is the protection against overload.

## 10. Monitoring and alerts

`GET /health/redis` (internal): `{ "status": "healthy", "latencyMs": 2 }`, 503 when unhealthy.
It requires `X-Internal-Health-Token: <INTERNAL_HEALTH_TOKEN>`. Without a configured token it
answers only outside staging/production. Any other caller gets a 404.

Application metrics (via `MetricsRecorder`; no metrics backend is approved yet, so they are a
no-op until one is wired):

| Metric                                                   | Labels                                                |
| -------------------------------------------------------- | ----------------------------------------------------- |
| `oes_cache_operations_total`                             | `category`, `outcome` = hit, miss, bypass, error, write, write_failure, invalidation, invalidation_failure |
| `oes_cache_command_duration_seconds`                     | `operation`                                           |
| `oes_cache_failures_total`                               | `operation`                                           |
| `oes_cache_breaker_state`                                | 0 closed, 1 half-open, 2 open                         |
| `oes_cache_ping_duration_seconds`                        |                                                       |
| `oes_exam_cache_prewarm_runs_total`                      | `status`                                              |

Hit ratio per category = hits / (hits + misses) × 100 (bypassed calls excluded), e.g.
`exam_paper` 98,500 hits / 1,500 misses = 98.5%. Until the metrics backend exists,
`/api/v1/admin/exam-cache/stats` shows the per-instance figures.

Infrastructure (ElastiCache / CloudWatch): `CPUUtilization`, `EngineCPUUtilization`,
`DatabaseMemoryUsagePercentage`, `CurrConnections`, `Evictions`, `CacheHits`/`CacheMisses`,
`ReplicationLag`, `NetworkBytesIn/Out`.

Suggested alarms (thresholds from production baselines):

- Log metric filter `exam paper pre-warm incomplete` ≥ 1 → page operations before the exam.
- Log message `cache circuit opened` → Redis outage (application view).
- `Evictions` > 0 sustained, or memory > 75% → capacity.
- `exam_paper` hit ratio drop during an exam window, `oes_cache_failures_total` rate.

## 11. Security

- ElastiCache in private subnets; the security group admits only the API tasks. Never public.
- In-transit encryption (`rediss://`, enforced in staging/production) and AUTH token or ACL user
  (enforced). At-rest encryption enabled on the replication group.
- `REDIS_URL` and `INTERNAL_HEALTH_TOKEN` come from Secrets Manager. They are never logged:
  connection errors log the message only, without the URL.
- Content cached: question stems and options shown to students, configuration and aggregates.
  No answer keys, correctness flags, passwords, tokens or personal contact data.
- `REDIS_KEY_PREFIX` per environment.

## 12. Capacity planning and load testing

Estimate (confirm with real papers):

| Item                    | Size                                                              |
| ----------------------- | ----------------------------------------------------------------- |
| One paper               | 35 questions × (stem ≈ 300 B + 4 options × ≈ 80 B + ids) ≈ 25 KB  |
| 1,000 student papers    | ≈ 25 MB payload, ≈ 50 MB with Redis overhead                      |
| Config, settings, dashboards, leaderboard | < 5 MB                                          |
| Connections             | 1 per API instance (ioredis multiplexes)                          |

A `cache.t4g.medium` primary with one replica (Multi-AZ, automatic failover) has ample headroom
for 1,000+ concurrent students. `exam_cache_prewarm_runs.payload_bytes` and
`redis_used_memory_bytes` give the real figures after the first pre-warm. Keys are bounded:
papers per exam × students, settings per tenant, and dashboards per tenant × filters, all with
TTLs.

Load test (k6 or Artillery) at 1,000+ students plus the agreed margin:

1. Pre-warm completes for the test exam (READY, counts match).
2. Login spike, instructions, start, `GET /questions`, answer saves, status polls, submit.
3. Measure p50/p95/p99, error rate, `exam_paper` hit ratio, Redis latency and memory, PostgreSQL
   CPU and connections. Target p95 < 500 ms.
4. Repeat with Redis stopped mid-test: no errors, latency within the agreed budget, PostgreSQL
   within capacity. Restart Redis and confirm the breaker closes and hit ratio recovers.

## 13. Runbook

- **Pre-warm alert before an exam.** Open `GET /admin/exam-cache/exams/:examId`.
  `EXAM_NOT_READY`: the question bank cannot fill the template, so fix the bank or template and
  `POST …/prewarm`. `CACHE_UNAVAILABLE`: check Redis, then `POST …/prewarm`. `PAPERS_MISSING`: check
  the worker logs, then retry. The exam can open anyway; papers fall back to PostgreSQL.
- **Redis down during an exam.** Nothing to do for correctness. Watch PostgreSQL CPU and
  connections; the circuit closes on its own when Redis returns.
- **Suspected stale data.** Exam papers and config cannot be stale (immutable or versioned keys).
  For settings or dashboards, wait for the TTL or delete the namespace for the organization
  (`SCAN` + `UNLINK` on `oes-prod:dashboard:*:{orgId}:*`). Never `FLUSHALL` in production
  without a plan: the next minutes then run on PostgreSQL alone.
- **Rotate the AUTH token.** Use ElastiCache token rotation (`ROTATE`, then `SET`), update the
  secret, and redeploy (rolling).

## 14. Not done here / to confirm

- Provisioning ElastiCache (Terraform/CDK), the security group and the secrets (`REQUIREMENTS.md`
  item 13).
- A metrics backend (Prometheus or CloudWatch EMF) for the `oes_cache_*` metrics and dashboards.
- The load tests and the resulting TTL, memory and instance figures.
- A shared Redis store for rate limits and an optional Redis session store
  (`decisions-and-open-questions.md` #3), part of OES-107.
- A frontend panel for pre-warm readiness.
