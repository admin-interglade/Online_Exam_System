# Portal Admin dashboard API

Read-only aggregates for the Portal Admin operations dashboard. Decision record:
[ADR 0007](adr/0007-admin-dashboard-read-model.md). OpenAPI: `/docs`, tag `admin-dashboard`.

## Confirmed endpoints vs. the epic's references

| Status                    | Endpoint                                                                          | Notes                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **New, implemented**      | `GET /api/v1/admin/dashboard/overview`                                            | Time zone, today, current week, max range, which widgets exist                                |
| **New, implemented**      | `GET /api/v1/admin/dashboard/students`                                            | `?schoolLimit` (1–50, default 10)                                                             |
| **New, implemented**      | `GET /api/v1/admin/dashboard/registrations`                                       | `?from&to`                                                                                    |
| **New, implemented**      | `GET /api/v1/admin/dashboard/payments`                                            | `?from&to`                                                                                    |
| **New, implemented**      | `GET /api/v1/admin/dashboard/exams`                                               | `?limit` (1–50, default 5) per phase                                                          |
| **New, implemented**      | `GET /api/v1/admin/dashboard/proctoring`                                          |                                                                                               |
| Not built (no capability) | bulk-upload job status                                                            | No table or module exists. `overview` reports `bulkUploads.available = false`                 |
| Not built (no capability) | system alerts                                                                     | No table or module exists. `overview` reports `systemAlerts.available = false`                |
| Referenced, not built     | R20–R22 `/api/admin/exams…`, R48–R49 `/api/attempts…`                             | Per-record exam admin and attempts; not dashboard aggregates. Not used by the dashboard       |
| Not built                 | drill-down listings (students, registrations, payments, exams, proctoring review) | Separate tickets. The frontend has the link targets and filter names ready, with `null` paths |

All endpoints: `{ data }` envelope (ADR 0001); 401 without a session; 403 (audited
`auth.access.denied`) for every role except Portal Admin; data of the caller's organization only.
Counts are integers. Money is a decimal string per ISO-4217 currency, never summed across
currencies.

## Reporting periods

- Days are calendar days in `PUBLIC_SITE_TIME_ZONE` (default `Asia/Kolkata`). A day runs from
  00:00 to 24:00 local time.
- **Today** = the current local day. **Current week** = Monday of this week to today.
- `?from=YYYY-MM-DD&to=YYYY-MM-DD`: both or neither (default: the current week); `to ≥ from`;
  at most 366 days; unknown parameters are rejected. Any violation is `400 VALIDATION_FAILED`
  with the offending field.
- Only registrations and payments accept a range (`overview.widgets.*.supportsDateRange`). Student
  counts, exams and the proctoring queue are current totals.

## What each number means

| Widget        | Number                 | Rule                                                                                                                                                                    |
| ------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| students      | schools total / active | `schools` rows / `is_active`                                                                                                                                            |
|               | students total         | `student_profiles` rows (one per student), any account status; `byAccountStatus` splits them by `users.status`                                                          |
|               | by category            | every category (empty ones too) in priority order; `pendingCategoryReview` = students without a category. Sum = total                                                   |
|               | by school              | top `schoolLimit` schools by student count; `remainingSchools` / `remainingStudents` cover the rest; `atUnlistedSchool` = students who typed a school name. Sum = total |
| registrations | student registrations  | `student_profiles.created_at` in the period (account created)                                                                                                           |
|               | exam enrolments        | `exam_registrations.created_at` in the period, any status (cancelled included); `inRangeByStatus` splits the range                                                      |
|               | daily                  | both counts per local day of the range, zeros included                                                                                                                  |
| payments      | by status              | payments with `created_at` in the range, per `payments.status`; every schema status listed, zeros included                                                              |
|               | by group               | PAID = SUCCEEDED + PARTIALLY_REFUNDED; PENDING = CREATED + PENDING; UNSUCCESSFUL = FAILED + CANCELLED; REFUNDED = REFUNDED. Each payment is in exactly one group        |
| exams         | live                   | `status = PUBLISHED` and `starts_at ≤ now < ends_at`                                                                                                                    |
|               | upcoming               | `status in (SCHEDULED, PUBLISHED)` and `starts_at > now`; drafts, closed and archived exams are never listed                                                            |
|               | per exam               | `confirmedRegistrations` = CONFIRMED enrolments; `attempts` = every attempt row once, by current status (`submitted` = SUBMITTED + AUTO_SUBMITTED)                      |
| proctoring    | pending review         | `proctoring_snapshots` with a non-empty `flags` array and `review_status = PENDING`; plus distinct attempts and exams, and the oldest capture time                      |

## Security notes

- No endpoint returns student names, contact details or ids of students; only counts, school and
  category names, and exam titles.
- Reads are not audited (nothing changes and no personal data leaves); denials are.
- Drill-down pages must authorize every request themselves; a dashboard link grants nothing.

## Performance

Every query filters by `organization_id` and uses existing indexes (`ix_users_*`,
`ix_student_profiles_*`, `ix_exam_registrations_*`, `ix_payments_organization_school_status`,
`ix_exams_organization_status_starts_at`, `ix_exam_attempts_exam_status`,
`ix_proctoring_snapshots_review_queue`). Ranges are capped at 366 days and lists at 50 items.
Load testing with production-sized data has not been done yet.

The school list exists ([school-management-api.md](school-management-api.md)); the dashboard's
"Registered schools" number links to it.
