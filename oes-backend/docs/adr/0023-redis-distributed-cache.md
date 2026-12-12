# 0023. Redis as a distributed cache; immutable exam paper snapshots in PostgreSQL

- Status: Proposed (2026-12-12). TTLs, capacity and the pre-warm lead time await load testing.
- Context: 1,000+ students start an exam in the same minute. Every API instance must serve them
  with low latency, without pushing all reads to PostgreSQL, and without any instance holding
  state the others need.

## Context

Before this change every exam request read question stems and options live from `questions` and
`question_options`, and every dashboard ran its aggregates on each call. A paper was drawn at
random when the attempt started, so there was nothing to prepare before the exam, and a question
edited during an exam changed what students saw.

## Decision

1. **Redis (ElastiCache) is a shared cache, never a store.** One `CacheService`
   (`src/common/cache`) is the only code that talks to Redis. Every cached value has a PostgreSQL
   source and a TTL. With `REDIS_URL` unset the service is a pass-through.
2. **Failures degrade, never break.** Command timeout (250 ms), no offline queue, a circuit
   breaker, and fallback to the loader. Redis is a non-critical readiness check, so an outage does
   not take every instance out of the load balancer.
3. **Exam papers become immutable snapshots in PostgreSQL** (`exam_paper_snapshots`) holding the
   order and the student-visible content only. Attempts point at their snapshot
   (`exam_attempts.paper_snapshot_id`). Redis keeps copies keyed by exam, paper version and
   snapshot. A cache miss or a resume therefore always returns the same paper.
4. **Pre-generation.** A background worker prepares every paper before the exam window
   (COMMON for fixed-question exams, one per confirmed registration otherwise), caches and verifies
   them, records the counts in `exam_cache_prewarm_runs`, and alerts when not READY. The start
   uses a pre-generated paper when it is still valid (eligible questions, none edited since),
   otherwise it composes one as before.
5. **Versions maintained by the database.** `exams.config_version` and `exams.paper_version` are
   bumped by triggers and embedded in keys, so no code path can serve configuration or papers of
   an older version.
6. **Invalidate after commit.** A failed invalidation is logged and bounded by the TTL; it never
   fails or rolls back the business operation.
7. **Not cached:** answers (always persisted in PostgreSQL before the response), the exam timer
   and session (read from the attempt row, which every exam request reads and locks anyway).

## Consequences

- PostgreSQL stays authoritative. Losing Redis costs latency and database load, not data.
- Students now see a question as it was when their paper was prepared. An edit after that
  reaches new papers only: a pre-generated paper with an edited question is discarded at start.
- New rows: one snapshot per student and exam (≈ 25 KB each). Snapshots are kept with the attempt
  for audit; retention follows the attempts' retention once it is decided.
- Dashboard figures may be up to `CACHE_TTL_DASHBOARD_SECONDS` old, except right after result
  publication or ranking, which clear them. This replaces the "no cache" stance of ADR 0015 for
  the organization dashboard.
- Operations gets a new alert (pre-warm incomplete) and a new dependency to provision.
- Remaining work: [caching.md §14](../caching.md#14-not-done-here--to-confirm).
