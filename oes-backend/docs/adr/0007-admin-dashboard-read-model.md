# 0007. Portal Admin dashboard: per-widget aggregate endpoints over plain SQL

- Status: Accepted (2026-12-03)
- Context: Portal Admin dashboard epic (operations overview)

## Context

The Portal Admin dashboard needs counts across schools, students, registrations, payments,
exams, attempts and proctoring. Only some of those tables have modules (schools, auth,
student-categories, exams); registrations, attempts, payments and proctoring have tables but no
module yet, and bulk-upload jobs and system alerts have neither. The epic's API references
(R20–R22 exam admin, R48–R49 attempts) are per-record CRUD and do not provide aggregates, and the
epic asks that each widget load, fail and retry on its own and never show made-up numbers.

Module rules forbid importing another module's repository or table types. Declaring Kysely types
for the module-less tables inside the dashboard would make the dashboard their owner, and a later
module declaring the same table with different column types would no longer compile.

## Decision

1. A read-only `admin-dashboard` module serves `GET /api/v1/admin/dashboard/<widget>` for
   `overview`, `students`, `registrations`, `payments`, `exams` and `proctoring`: one endpoint
   per widget, all guarded by the
   existing `portal-admin-dashboard:view` permission (Portal Admin only) and scoped to the
   caller's organization. No new permission or migration.
2. The repository uses Kysely's `sql` template (every value bound) instead of typed query
   builders, so it reads other modules' tables without importing or declaring their types.
3. Bulk uploads and system alerts are reported by `GET /overview` as
   `{ available: false, reason: "NOT_IMPLEMENTED" }`. No endpoint returns zeros for them.
4. Reporting days are calendar days in `PUBLIC_SITE_TIME_ZONE` (the organization's operating time
   zone, default `Asia/Kolkata`); weeks start on Monday; a range is at most 366 days.

## Consequences

- Each widget can fail alone; the frontend shows an error and a retry for that widget only.
- The queries are not type-checked against the schema. The PostgreSQL integration test
  (`tests/integration/admin-dashboard.test.ts`) runs every query against the migrated schema and
  checks the numbers, so a renamed column fails CI.
- When the registrations, payments, attempts or proctoring modules land, the dashboard can keep
  its SQL or call services those modules export; it must not import their repositories.
- When bulk-upload jobs or system alerts are built, add their endpoints here and flip their
  `available` flags; the frontend already renders the flag.
- If organizations ever need different time zones, add a per-organization setting and pass it
  instead of the global one.
