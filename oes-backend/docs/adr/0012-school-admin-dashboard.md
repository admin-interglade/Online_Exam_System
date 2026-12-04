# 0012. School Admin dashboard: school from the session, aggregate-only cross-school ranking

- Status: Proposed (2026-12-04); the calculation rules marked "to confirm" in
  [school-admin-dashboard-api.md](../school-admin-dashboard-api.md) await business sign-off
- Context: School Admin dashboard story (registrations, payments, exams, attendance and pass
  rates, top performers, school ranking, bulk uploads)

## Context

School Admins need one page about their own school. The story's API references (R59–R62 admin
student management, R48–R49 attempts) are per-record and organization-level; none gives
school-scoped aggregates. Student management (ADR 0010) refuses school-scoped principals. The
data needed is already in tables that copy `school_id` from the student when a row is created
(`student_profiles`, `exam_registrations`, `exam_attempts`, `results`, `payments`). Bulk-upload
jobs have no table or module. The story requires that the school never come from the request,
that one failing widget not block the others, and that the cross-school ranking expose
aggregates only.

## Decision

1. A read-only `school-admin-dashboard` module serves
   `GET /api/v1/school-admin/dashboard/{overview,students,payments,exams,performance,top-performers,ranking}`,
   one endpoint per widget, guarded by the existing `school-admin-dashboard:view` permission
   (School Admins only). No new permission or migration.
2. **The school comes only from the session** (`principal.tenant.schoolId`, re-read from
   `users.school_id` on every request; a deactivated school already revokes access, ADR 0008).
   No endpoint accepts a school id: the strict query schemas answer 400 to `schoolId` or any other
   unknown parameter. A principal without a school scope gets 403. Every query filters by
   `organization_id` and `school_id`.
3. **The ranking query compares schools inside SQL and returns one row**: the caller's school's
   figures plus organization-wide counts and the mean. No other school's id, name, figures or
   students are selected out of the database.
4. Plain SQL through Kysely's `sql` template, for the same reason as ADR 0007 (the tables belong
   to modules that do not exist yet). Reporting periods, payment groups and money summing are
   reused from `admin-dashboard` through its `index.ts`, so both dashboards count alike.
5. Bulk uploads are reported by `overview` as `{ available: false, reason: "NOT_IMPLEMENTED" }`.
   No endpoint returns zeros for them.
6. Rates are `null` (shown as "—"), never 0 %, when there is nothing to divide by.

## Consequences

- Isolation is tested against PostgreSQL (`tests/integration/school-admin-dashboard.test.ts`):
  another school and another organization hold the same kinds of rows, and no other school's or
  student's id may appear in any response.
- Drill-down pages for School Admins (students, payments, exam details and results, uploads) do
  not exist; the frontend keeps their paths `null` and shows plain figures until they ship.
  Those pages must authorize themselves.
- The provisional calculation rules (default period, expected participants, attendance, pass
  rate, best result, ranking metric and the 5-result minimum) live in
  `school-admin-dashboard.rules.ts` and the repository; changing one is a code change plus a test
  change, not a migration. If the business wants them configurable per organization, move them
  into the `system-settings` catalog.
- When bulk-upload jobs are built, add `GET /bulk-uploads` here (scoped to the school) and flip
  `widgets.bulkUploads.available`; the frontend already renders the flag.
