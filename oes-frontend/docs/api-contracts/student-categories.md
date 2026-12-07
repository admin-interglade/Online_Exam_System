# Student categories and exam age eligibility — frontend contract

**Source:** ticket "Portal Admin — Student Category Management". Page: `/app/student-categories`
(sidebar "Student categories"). Viewing needs `student-categories:read`; the exam panel needs
`exams:read`, and editing an exam's ages needs `exams:manage`. The backend validates everything
(including overlap between categories) and is the only authority; the browser only checks input
for quick feedback.

## What is wired today

| Ref | Method | Path (relative to `VITE_API_BASE_URL`) | Used for                                          |
| --- | ------ | -------------------------------------- | ------------------------------------------------- |
| R20 | GET    | `/admin/exams/:id`                     | Open an exam and show its minimum and maximum age |
| R22 | PUT    | `/admin/exams/:id`                     | Save a changed age range, then re-read with R20   |
| R21 | POST   | `/admin/exams`                         | Service method only (`createExam`); no screen yet |
| —   | GET    | `/public/categories`                   | The category list (active categories, read-only)  |

**R20 response as read:** the exam object, inside `{ data }` or bare. Fields used: `id`
(required), `title` or `name`, `status`, `minAge`, `maxAge`. Ages must be whole numbers of 0 or
more; anything else is shown as "Not set". `status` is shown as the exam's _publication status_
only when it is `DRAFT`, `PUBLISHED` or `UNPUBLISHED`; it is never used as a category status.

**R22 / R21 request as sent:** `{ "minAge": 9, "maxAge": 12 }` and nothing else.

**Errors:** 400/422 field errors on `minAge` / `maxAge` show the backend's `details[].issue`
text beside the field; 409 shows a "conflicts with existing data" message; 401, 403, 404,
network, timeout and 5xx each have their own message. Entered values are kept after a failed
save, and the Save button cannot be pressed twice while a request is running.

## To confirm with the backend team

These are assumptions made from the ticket, because the R20–R22 schemas are not in this
repository and `oes-backend` does not serve these routes yet.

1. **Field names** `minAge` / `maxAge` on R20, R21 and R22 (camelCase, per api-conventions).
2. **R22 accepts a body with only the age fields.** If PUT needs the whole exam, the request must
   be built from the full R20 response instead; say which fields are writable.
3. **R21's full request schema.** Creating an exam needs more than ages (title, category, level,
   duration …), so no screen calls R21 yet.
4. **Publication status values.** The ticket lists `DRAFT`, `PUBLISHED`, `UNPUBLISHED`; the `exams`
   table allows `DRAFT`, `SCHEDULED`, `PUBLISHED`, `CLOSED`, `ARCHIVED`. Other values are shown as
   "Not provided" today.
5. **How a conflict (409) or overlap is explained.** The API client deliberately ignores the
   error envelope's `message`; only `details[].field` + `issue` reach the UI. An overlap
   explanation should therefore come as a field detail.

## API dependencies (not built, switched off in the UI)

No endpoint below exists in the API specification. Nothing has been invented: the paths are
`null` in `services/endpoints/exam-configuration-endpoints.ts` (`STUDENT_CATEGORY_ENDPOINTS`),
and the matching actions are disabled or absent.

| Needed for                                 | What the backend must provide                                                                                                | Current behaviour                                                           |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Full category list with filters            | List of all categories (active and inactive) with name, min/max age, grades, cut-off date, status, linked exams; filters     | List comes from `/public/categories`: active only, name search in browser   |
| Create category                            | Create endpoint, or R21 extended; request schema and validation rules                                                        | "Create category" button is shown disabled                                  |
| Edit category                              | Update endpoint, or R22 extended                                                                                             | Not offered; only an exam's ages can be edited                              |
| Category name, grades, cut-off date        | Request/response fields. Note: `student_categories` stores `min_grade`/`max_grade` (a range, not a list) and no cut-off date | Fields are built but hidden (`CATEGORY_CONTRACT.examFields` in `access.ts`) |
| Activate / deactivate                      | Status endpoint; rule for categories linked to students or exams (deactivate, never delete)                                  | No action shown; no Delete action exists                                    |
| Grade list for the grade field             | Confirm `/public/eligibility-options` → `grades` is the right source                                                         | Used only when the grade field is switched on                               |
| Age on cut-off date rule; past/future rule | Business rule                                                                                                                | Only "is a real calendar date" is checked                                   |
| Overlap rules                              | Backend enforcement + error shape                                                                                            | No client-side overlap warning (the list has no numeric ranges)             |

## Switching a capability on

1. Set the confirmed path in `STUDENT_CATEGORY_ENDPOINTS`, or flip the field in
   `CATEGORY_CONTRACT.examFields`.
2. Add the confirmed request field to `ExamAgeInput` / `examAgeInputFrom` and the service body.
   Until then the field is never sent.
3. Validation for name, grades and cut-off date already exists in `category-model.ts`.

## Daily practice limit (category override)

R20 also returns `practiceDailyLimit` (0–1000 or null) and `practiceLimitEnabled`; R22 accepts the same two fields, sent only when changed. They set the override of the exam's **category** (all its exams). The dialog's practice section and the details row "Daily practice limit (whole category)" use them. See `docs/api-contracts/practice-test.md` and `oes-backend/docs/practice-tests-api.md`.
