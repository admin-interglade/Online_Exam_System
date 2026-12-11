# 0010. Central student management: corrections with history, deactivation, transactional merge, change requests

- Status: Accepted (2026-12-03)
- Context: Student management epic (search, details, corrections, deactivation, duplicate merge,
  profile change requests)

## Context

Portal Admins need one place to search students of every school, see their payments, attempts,
results and proctoring flags, correct date of birth, grade and school (with category
recalculation), deactivate accounts, merge duplicates, and decide profile change requests. The
epic references R59–R62 (`/api/admin/students…`) but no student administration endpoints, change
requests or merge history existed.

## Decision

1. **Endpoints.** A `student-management` module serves `/api/v1/admin/students` (R59 list, R60
   detail and R62 update under the versioned base path, plus sections, deactivate/reactivate,
   merge preview and merge, change requests) and `/api/v1/student/profile-change-requests` for
   students. R61 (create student) is not part of this epic and is not built. The `{ data }`
   envelope is kept (ADR 0001), not the epic's illustrative `{ success, … }` bodies.
2. **Permissions.** Reads `students:read`, changes `students:manage`; the payments, attempts,
   results and proctoring sections also need `payments:read`, `attempts:read`, `results:read`,
   `proctoring:read`. School-scoped callers (School Admins) are refused: this is the
   organization-wide screen. Another organization's student is 404.
3. **Data access.** The module owns `student_profile_changes`, `profile_change_requests` and
   `student_merges` (migration `202612030002`) and reads/writes the other modules' tables with
   bound `sql` templates, as ADR 0007 does; the PostgreSQL test runs every query.
4. **Corrections.** DOB, grade and school, with a required reason. Age is counted on the
   organization's age cut-off date (System Settings `registration.age-cutoff-date`), or on the
   registration date (the basis the category was assigned on) when none is set, and must be 4–18; the category
   is re-resolved with the same rules as registration whenever DOB or grade changes (an
   ambiguous or missing match becomes PENDING_REVIEW, never a guess). Old and new values,
   categories before/after, actor and reason go to `student_profile_changes`; the audit event
   records only field names.
5. **Statuses.** ACTIVE, PENDING_PAYMENT, DEACTIVATED (`users.status = DISABLED`, reason, who,
   when, and the status to restore), MERGED. Deactivation needs a reason and ends sessions;
   reactivation restores the previous status.
6. **Merge** (source → target, same organization): requires a reason, an identity-verification
   note and `confirm: true`. In one transaction with both accounts locked in a fixed order,
   payments, registrations, attempts and results move to the target (answers and proctoring
   follow their attempts). Refused with 409 when both are registered for the same exam, both
   paid the registration fee, or the source has an attempt in progress. The source is
   deactivated and marked merged (data kept, sessions ended, pending requests cancelled); a
   target waiting for its fee becomes ACTIVE when a paid fee moves in. A source merges once.
7. **Change requests.** One PENDING request per student (unique index). Approval applies the
   change through the same correction path inside the decision transaction; a request is
   decided once (409 afterwards).
8. **Search.** Filters run in SQL within one organization; trigram indexes on name and email are
   created when `pg_trgm` is available (the migration skips them otherwise).

## Consequences

- The student-facing "request a correction" form is not built in the frontend yet; the API is.
- Merges are not reversible through the API; the `student_merges` row records what moved.
- Section lists show the newest 100 rows with a `truncated` flag.
