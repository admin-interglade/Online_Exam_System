# Student categories and exam age eligibility — frontend contract

**Source:** ticket "Portal Admin — Student Category Management" and oes-backend
`modules/student-categories` (`student-category-management.*`) and `modules/exams`
(`admin-exams.*`). Page: `/app/student-categories` (sidebar "Student categories"). Viewing needs
`student-categories:read`; creating, editing and changing status need
`student-categories:manage` as well. The exam panel needs `exams:read`; editing an exam needs
`exams:manage`. The backend validates everything (including overlap between active categories)
and is the only authority; the browser only checks input for quick feedback.

## Category management — `/admin/student-categories`

Paths: `STUDENT_CATEGORY_ENDPOINTS` in `services/endpoints/exam-configuration-endpoints.ts`.
Service and strict parsers: `services/student-categories/student-category-service.ts`; hooks:
`hooks/use-student-category-queries.ts`.

| Method | Path              | Request                                                                                                                              | Response                                            |
| ------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| GET    | `/`               | `?page&pageSize&q&status(ACTIVE\|INACTIVE)&age&grade`                                                                                | `{ data: StudentCategory[], meta: { pagination } }` |
| GET    | `/:id`            | —                                                                                                                                    | `{ data: StudentCategoryDetail }`                   |
| POST   | `/`               | strict: `name, minAge, maxAge, grades[]`, `ageCutoffDate?`, `priority?` (default 100), `code?` (generated), `active?` (default true) | 201 `{ data: StudentCategoryDetail }`               |
| PUT    | `/:id`            | partial: any of `name, minAge, maxAge, grades, ageCutoffDate, priority` + `expectedUpdatedAt`                                        | `{ data: StudentCategoryDetail }`                   |
| POST   | `/:id/activate`   | `{ expectedUpdatedAt? }`                                                                                                             | `{ data: StudentCategoryDetail }`                   |
| POST   | `/:id/deactivate` | `{ expectedUpdatedAt? }`                                                                                                             | `{ data: StudentCategoryDetail }`                   |

There is no DELETE: categories linked to students or exams are deactivated, never removed. The
code and the status are not editable through PUT.

**StudentCategory:** `id, code, name, minAge, maxAge, minGrade, maxGrade, grades[],
ageCutoffDate (YYYY-MM-DD | null), priority (1–1000, lower wins), status (ACTIVE | INACTIVE),
active, availableForNewExams, examCount, studentCount, createdAt, updatedAt`. The detail adds
`exams[] { id, title, status }`.

**Rules mirrored in the form** (`category-form-model.ts`): name up to 100 characters; ages 0–100
with min ≤ max; grades 1–12, at least one, consecutive (stored as a range); code
`^[A-Z0-9][A-Z0-9_-]{0,49}$` (create only); priority 1–1000; cut-off date a real calendar day.

**Errors.** 400/422 `details[].field` + `issue` are shown beside the field. 409 `CONFLICT` with a
field detail is a name / code clash or an overlap with another active category (reported on
`minAge`, naming the other category). 409 **without** details is a stale `expectedUpdatedAt`
("changed by someone else"): the edit dialog offers "Reload latest values" (GET `/:id`) and
keeps the dialog open; the status dialog asks the admin to close it (the list has been reloaded).
Every write refreshes the list.

## Exam configuration — `/admin/exams` (R20–R22)

| Ref | Method | Path               | Used for                                                     |
| --- | ------ | ------------------ | ------------------------------------------------------------ |
| R20 | GET    | `/admin/exams/:id` | Open an exam: its own ages, practice limit, status           |
| R22 | PUT    | `/admin/exams/:id` | Save changed ages / practice limit (only the fields changed) |
| R21 | POST   | `/admin/exams`     | Service method only (`createExam`); no screen yet            |

**R21 request** (`CreateExam`, strict): `code, title, description?, categoryId, examLevelId,
minAge?, maxAge? (together, within the category's range), durationMinutes (1–1440), totalMarks
(> 0), passMarks?`. A new exam is always `DRAFT`.

**Publication status** (`status`) is one of `DRAFT`, `SCHEDULED`, `PUBLISHED`, `CLOSED`,
`ARCHIVED`; it is never used as a category status.

## Daily practice limit (category override)

R20 also returns `practiceDailyLimit` (0–1000 or null) and `practiceLimitEnabled`; R22 accepts the same two fields, sent only when changed. They set the override of the exam's **category** (all its exams). The dialog's practice section and the details row "Daily practice limit (whole category)" use them. See `docs/api-contracts/practice-test.md` and `oes-backend/docs/practice-tests-api.md`.
