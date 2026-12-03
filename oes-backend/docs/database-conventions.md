# Database conventions (PostgreSQL)

The foundation contains **no business tables**. These rules apply to every module migration.

## Connectivity

| Concern     | Setting                                                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Credentials | `DATABASE_URL` from the secret store; least-privilege app role (DML only). Migrations run as a separate owner role                                                             |
| TLS         | `DATABASE_SSL_MODE=verify-full` enforced in staging/production; `DATABASE_SSL_CA_FILE` for a private CA                                                                        |
| Pool        | `DATABASE_POOL_MAX` per instance. Size so `instances × pool_max` stays below the server's `max_connections` minus admin headroom. Use PgBouncer (transaction mode) beyond that |
| Timeouts    | connect `DATABASE_CONNECT_TIMEOUT_MS`, `statement_timeout`, `idle_in_transaction_session_timeout` (2× statement)                                                               |
| Startup     | `waitUntilReady` retries `DATABASE_STARTUP_RETRIES` times, then exits non-zero                                                                                                 |
| Shutdown    | Pool is drained after the HTTP server stops accepting requests                                                                                                                 |
| Logging     | Failed and slow (`DATABASE_SLOW_QUERY_MS`) queries logged with SQL text only, never parameters                                                                                 |

## Naming

- Tables: `snake_case`, plural (`exam_sessions`). Join tables: `<a>_<b>` (`exam_paper_questions`).
- Columns: `snake_case`. FKs: `<singular>_id` (`school_id`). Booleans: `is_`/`has_`. Times: `_at`.
- Constraints/indexes: `pk_<table>`, `fk_<table>_<column>`, `uq_<table>_<cols>`, `ck_<table>_<rule>`,
  `ix_<table>_<cols>`. Triggers: `trg_<table>_<purpose>`.

## Standard columns

| Column                     | Type                                   | Rule                                                                                                    |
| -------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `id`                       | `uuid` PK, `default gen_random_uuid()` | Never expose sequential IDs. Switch the default to `uuidv7()` once on PostgreSQL 18+ for index locality |
| `organization_id`          | `uuid not null`                        | Every tenant-owned row                                                                                  |
| `school_id`                | `uuid` (null = organization-level)     | School-scoped rows                                                                                      |
| `created_at`, `updated_at` | `timestamptz not null default now()`   | `updated_at` maintained by `set_updated_at()` trigger                                                   |
| `created_by`, `updated_by` | `uuid`                                 | Where accountability matters (otherwise use audit events)                                               |
| `deleted_at`               | `timestamptz`                          | Only when soft delete is a requirement; partial unique indexes `where deleted_at is null`               |
| `version`                  | `integer not null default 1`           | Optimistic locking for concurrently edited rows (exam papers) → 409 on mismatch                         |

Always `timestamptz` (stored UTC). Money: `bigint` minor units + `char(3)` currency. Text: `varchar(n)` /
`text` with a check. Enumerations: `text` + check constraint (easier to evolve than PG enums).

## Relationships, constraints, indexes

- Declare every FK with an explicit `on delete` (`restrict` by default; `cascade` only for owned children).
- Enforce invariants in the database too: `not null`, `unique`, `check`. The app validates first for nice errors.
- Index every FK and every column used in tenant-scoped filters, led by `organization_id`
  (`(organization_id, school_id, created_at)`). Check plans with `EXPLAIN (ANALYZE, BUFFERS)` for new list queries.
- Avoid `select *` in hot paths, N+1 loops, and unbounded queries. Every list is paginated.

## Tenant scoping

- Repositories apply `organization_id`/`school_id` filters on **every** query (see the module template).
- Services call `requireTenant(principal)` and `assertWithinTenant` on loaded resources.
- Cross-tenant access to a resource loaded by id returns 404; a client-supplied school or student id outside the caller's scope returns 403 (ADR 0003).
- Every `organization_id` references `organizations`; use the helpers in `src/database/migration-helpers.ts` (`organizationColumn`, `auditColumns`, `withUpdatedAtTrigger`).
- Defence in depth (recommended once modules exist): PostgreSQL Row-Level Security with
  `set_config('app.organization_id', …, true)` per transaction. **Open question:** see decisions doc.

## Transactions

- Services own boundaries via `withTransaction(db, async (trx) => …)`. Repositories accept `DbExecutor`.
- Keep them short. Never call external providers inside a transaction (use an outbox table when
  a provider call must follow a commit).
- Use `serializable` / `select … for update` only where a race is real (seat allocation, result publication).

## Migrations

- `npm run db:migration:create -- <summary>` creates `src/database/migrations/YYYYMMDDHHMM_<summary>.ts`.
- Forward-only in shared environments: `down` exists for local use, and the CLI refuses `down` in staging/production.
- Expand → migrate → contract for breaking changes (add nullable column, backfill, then enforce/remove).
- Index large tables with `create index concurrently` (in a migration without a transaction).
- Migrations run as a release step (`node dist/database/cli/migrate.js latest`) before new instances start.
  The migrator holds a lock table, so concurrent runs are safe.
- Never edit an applied migration; add a new one.

## Seeds

See `src/database/seeds/README.md`. Seeds hold reference data plus synthetic demo data for local/dev only,
are idempotent, and contain no real personal data.

## Backups and retention (operations policy, to be approved)

| Item           | Proposed standard                                                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backups        | Managed PostgreSQL with point-in-time recovery; daily snapshot; ≥ 30-day retention; encrypted; copy in a second region                                                    |
| Restore drills | Quarterly restore to an isolated environment, timed against RTO/RPO targets                                                                                               |
| Targets        | RPO ≤ 15 min, RTO ≤ 4 h (to confirm)                                                                                                                                      |
| Data retention | Per-entity policy defined by each module (exam attempts, results, audit) in line with applicable law and the organization's policy. Purge jobs are idempotent and audited |
| Non-production | Never restore production personal data into dev/staging without anonymization                                                                                             |
