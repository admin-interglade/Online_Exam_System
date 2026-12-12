# Student management API

Decision record: [ADR 0010](adr/0010-student-management.md). OpenAPI: `/docs`, tag `students`.
Admin routes: session, `students:read` (reads) or `students:manage` (changes), organization-level
caller (School Admins are refused), students of the caller's organization only (404 otherwise).

## Confirmed endpoints vs. the epic's references

| Epic reference / gap                    | Status               | Endpoint (`/api/v1`)                                                                                  |
| --------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------- |
| R59 list students + advanced search     | **Implemented**      | `GET /admin/students?page&pageSize&name&email&mobile&schoolId&category&grade&status&sort`             |
| R60 student details                     | **Implemented**      | `GET /admin/students/{id}`                                                                            |
| R62 update student                      | **Implemented**      | `PATCH /admin/students/{id}` (`dateOfBirth?`, `grade?`, `schoolId?`, `reason`)                        |
| R61 create student                      | Not built            | Not in this epic's scope; students register themselves                                                |
| Filter options                          | **New, implemented** | `GET /admin/students/options` (categories, grades, statuses)                                          |
| Payments, attempts, results, proctoring | **New, implemented** | `GET /admin/students/{id}/payments`, `/attempts`, `/results`, `/proctoring`                           |
| Audit history                           | **New, implemented** | `GET /admin/students/{id}/history`                                                                    |
| Deactivation                            | **New, implemented** | `POST /admin/students/{id}/deactivate`, `/reactivate` (`{ reason }`)                                  |
| Duplicate merge                         | **New, implemented** | `GET /admin/students/merge-preview?sourceId&targetId`, `POST /admin/students/merge`                   |
| Change request list / decision          | **New, implemented** | `GET /admin/students/change-requests?status&page`, `GET …/{requestId}`, `POST …/{requestId}/decision` |
| Change request submission (students)    | **New, implemented** | `GET                                                                                                  | POST /student/profile-change-requests` |

Responses use the `{ data }` envelope; the epic's JSON samples were illustrative.

## Rules

- **Search.** `name`, `email` substring; `mobile` digits anywhere; `category` is a category id or
  `PENDING_REVIEW`; `status` is `ACTIVE`, `PENDING_PAYMENT`, `DEACTIVATED` or `MERGED`; sort by
  `name`, `email`, `grade`, `registeredAt` (default newest first).
- **Corrections.** Reason 5–500 characters is required. DOB must give an age of 4–18 on the age
  cut-off date (System Settings), or on the registration date when none is set; grade 1–12; school must be an active school of the organization (403 for
  another organization's, 409 `SCHOOL_INACTIVE`). The response lists `updatedFields` and the
  category before and after; it is recalculated when DOB or grade changes.
- **Deactivation** needs a reason, ends sessions and blocks sign-in; reactivation restores the
  previous status. Merged accounts cannot be changed (409 `STUDENT_MERGED`).
- **Merge** body: `sourceStudentId`, `targetStudentId`, `reason`, `identityVerification`,
  `confirm: true`. 409 `STUDENT_MERGE_CONFLICT` (details per conflict) when both are registered for
  the same exam, both paid the registration fee, or the source has an attempt in progress. The
  result lists rows moved per table.
- **Change requests.** Students may have one PENDING request (409 `CHANGE_REQUEST_PENDING`).
  Decisions need a reason; approval applies the change (same rules as a correction); a decided
  request answers 409 `CHANGE_REQUEST_DECIDED`.
- **Sections** show the newest 100 rows and `truncated` when there are more.

## Data mapping

| Epic requirement                       | Where it lives                                                             |
| -------------------------------------- | -------------------------------------------------------------------------- |
| Student, school, category              | `users`, `student_profiles`, `schools`, `student_categories`               |
| Profile change history (old/new value) | `student_profile_changes`                                                  |
| Deactivation reason                    | `student_profiles.deactivated_at`, `deactivated_by`, `deactivation_reason` |
| Merge history                          | `student_merges`, `student_profiles.merged_into_user_id`                   |
| Profile change requests                | `profile_change_requests`                                                  |
| Administrative audit                   | Audit trail: `students.profile.updated`, `students.account.deactivated     | reactivated | merged-away | merged-into`, `students.change-request.submitted | approved | rejected` |

Migration: `202612030002_student_management`.

## Not done

- Student-facing frontend form for change requests (the API exists).
- Load testing with production-sized data.
