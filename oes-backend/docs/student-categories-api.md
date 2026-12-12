# Student category management and exam age configuration (Portal Admin, epic 52)

Frontend contract: `oes-frontend/docs/api-contracts/student-categories.md`. All routes are under
`/api/v1`, need a session, and are scoped to the caller's organization (other organizations' ids
are 404). Responses use the standard `{ data }` / `{ error }` envelopes (camelCase).

## Decisions

- **Exam routes are R20–R22 (`/admin/exams`).** No `/api/category` endpoint exists. Category
  configuration lives under the same `/admin` namespace as other Portal Admin screens.
- **A category is the existing `student_categories` row.** Added: `age_cutoff_date` (date, null).
  Grades are stored as an inclusive RANGE (registration and the public eligibility check match
  on it), so a "grade combination" must be **consecutive**; the API accepts `grades: [4,5,6]`
  and rejects `[4,6]` on field `grades`. Responses return `minGrade`, `maxGrade` and `grades`.
- **Exam ages are new nullable `exams.age_min/age_max`** (both set or both null; migration
  `202612070001`). They may only narrow the exam's category range. The public eligibility check
  (`POST /public/eligibility-check` with `examId`) now also requires the age to be inside them.
- **Category status vs exam status are separate.** `status`/`active` on a category is
  `ACTIVE | INACTIVE`; an exam's `status` is its publication status. Neither is derived from
  the other.
- **Overlap rule (assumed, confirm):** two ACTIVE categories overlap when their age ranges AND
  grade ranges both intersect (inclusive). Checked inside a transaction (per-organization
  advisory lock) on create, edit and activate; inactive categories are ignored. Violation: `409`
  with `details[0] = { field: 'minAge', issue: 'Overlaps “<name>” …' }`. Existing data is not
  re-validated by the migration.
- **Cut-off date:** stored and returned as `YYYY-MM-DD`; validated as a real calendar date only.
  Not used for ages: ages are counted on one organization-wide date, the System Settings key
  `registration.age-cutoff-date` (see `configuration-api.md`), so every category sees the same age.
- **No delete.** Categories are deactivated; students and exams keep their category. An inactive
  category cannot be assigned to a new exam or when an exam's category changes (`409`, field
  `categoryId`). Re-activating re-runs the overlap check.

## Categories — `/admin/student-categories`

| Method | Path              | Permission                                       | Purpose                             |
| ------ | ----------------- | ------------------------------------------------ | ----------------------------------- |
| GET    | `/`               | `student-categories:read` (all admins)           | List with filters, paginated        |
| GET    | `/:id`            | `student-categories:read`                        | One category and the exams using it |
| POST   | `/`               | `student-categories:manage` (Portal / Org Admin) | Create (201)                        |
| PUT    | `/:id`            | `student-categories:manage`                      | Change the fields sent              |
| POST   | `/:id/deactivate` | `student-categories:manage`                      | Deactivate (idempotent)             |
| POST   | `/:id/activate`   | `student-categories:manage`                      | Activate (overlap-checked)          |

List query: `q` (name or code), `status` (`ACTIVE|INACTIVE`), `age`, `grade`, `page`, `pageSize`.
Create body: `name`, `minAge`, `maxAge`, `grades[]`, optional `ageCutoffDate`, `code` (generated
from the name when omitted), `priority` (default 100), `active` (default true). Unknown fields
are rejected. Update: same fields (no `code`/`active`), all optional, plus `expectedUpdatedAt`
(stale value → 409). Category fields: `id, code, name, minAge, maxAge, minGrade, maxGrade, grades,
ageCutoffDate, priority, status, active, availableForNewExams, examCount, studentCount,
createdAt, updatedAt`; detail adds `exams[{ id, title, status }]` (first 50).

## Exams — `/admin/exams` (Portal / Organization Admin with `exams:read` / `exams:manage`)

| Ref | Method | Path   | Purpose                                                                                                                                     |
| --- | ------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| R20 | GET    | `/:id` | Configuration incl. `minAge`, `maxAge`, `effectiveAgeRange`, `category`                                                                     |
| R21 | POST   | `/`    | Create a DRAFT exam: `code, title, categoryId, examLevelId, durationMinutes, totalMarks`, optional `description, passMarks, minAge, maxAge` |
| R22 | PUT    | `/:id` | Change the fields sent (the screen sends only `minAge`, `maxAge`); `null` ages clear the exam's own limits; optional `expectedUpdatedAt`    |

Not changed here: code, publication status, schedule (separate tickets). CLOSED/ARCHIVED exams
cannot be changed (409). Ages outside the category range → 400 on `minAge` / `maxAge`.

## Errors

400 `VALIDATION_FAILED` (field `details`), 401, 403 (audited), 404, 409 `CONFLICT` (overlap,
duplicate name/code, inactive category, stale `expectedUpdatedAt`).

## Audit

`student-categories.category.{created,updated,activated,deactivated}`, `exams.exam.{created,updated}`.

## Open items

Overlap rule and cut-off semantics need business sign-off; non-consecutive grade lists would
need a `grades` array column and a change to category matching in registration.
