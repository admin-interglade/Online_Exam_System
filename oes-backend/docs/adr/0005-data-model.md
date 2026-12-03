# 0005. Core data model conventions

- Status: Accepted (2026-12-02)
- Context ticket: data model epic (Organization → Schools → Users/Students; exams, attempts,
  results, payments, study materials, proctoring, audit)

## Decision

- **Hierarchy:** `organizations` → `schools` → `users` / `student_profiles`. Every tenant-owned
  table has `organization_id` (FK, `on delete restrict`) and, where it applies, `school_id`.
- **Denormalized tenant columns:** attempts, registrations, results and payments copy the
  student's `organization_id` / `school_id` when created, so scoped queries need no joins and
  history stays correct if a student changes school.
- **Keys:** UUID primary keys (`gen_random_uuid()`); natural keys get unique constraints
  (`exams (organization_id, code)`, `results (attempt_id)`, `payments (student_id, idempotency_key)`).
- **Allowlisted states:** status and type columns are `text` with `CHECK` constraints (easy to
  extend in a migration, unlike PostgreSQL enums).
- **Money and marks:** `numeric`, never floating point; currency is ISO 4217 `char(3)`.
- **Extensibility without schema changes:** exam levels and categories are rows; `exams.settings`,
  `questions.metadata` and `system_settings` hold per-feature options as validated JSONB.
- **Deletion behaviour:** business history is `restrict` (an exam with attempts cannot be
  deleted; deactivate it instead); child detail rows `cascade` (options with their question,
  answers with their attempt); actor references `set null` (`created_by`, `updated_by`).
- **Audit:** `created_at` / `updated_at` everywhere (trigger-maintained); `created_by` /
  `updated_by` on administrator-managed tables; full history in the append-only `audit_events`
  table (UPDATE, DELETE and TRUNCATE rejected by trigger).
- **Proctoring retention:** every snapshot and event row has `retention_until`; a purge job
  deletes images (`purged_at`) and then rows. The period comes from the `proctoring.retention`
  setting (open question #8 for the legal period).
- **Payments:** no card or bank data is stored; only gateway order and transaction ids, with a
  unique `provider_event_id` for idempotent webhooks.

See `docs/data-model.md` for every table and relationship.
