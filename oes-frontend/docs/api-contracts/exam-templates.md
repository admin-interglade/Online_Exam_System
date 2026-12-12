# Exam templates — frontend contract

**Source:** ticket "Portal Admin — Exam Template Management". Pages: `/app/exam-templates`
(sidebar "Exam templates"), `/app/exam-templates/new`, `/app/exam-templates/:templateId`
(`?version=n` opens an earlier version). The routes need `exams:read` and `exams:manage`; the
guard is for usability only, the backend authorizes every call.

**Backend contract:** `oes-backend/docs/exam-templates-api.md` (design: ADR 0020). That document
is the source of truth for paths, bodies, rules and error codes. This file records what the
frontend uses and what it deliberately does not do.

## What is wired today

The `oes-backend` `exam-templates` module serves every operation the screens need, so every path
in `services/endpoints/exam-template-endpoints.ts` (`EXAM_TEMPLATE_ENDPOINTS`) is set.

| Screen action                         | Request                                   | Status |
| ------------------------------------- | ----------------------------------------- | ------ |
| Categories, levels, defaults, limits  | `GET /admin/exam-templates/options`       | Wired  |
| List, search, filter, sort, page      | `GET /admin/exam-templates`               | Wired  |
| Open the latest or an earlier version | `GET /admin/exam-templates/:id?version=n` | Wired  |
| Create a draft                        | `POST /admin/exam-templates`              | Wired  |
| Save a draft                          | `PUT /admin/exam-templates/:id`           | Wired  |
| Validate against the question bank    | `POST /admin/exam-templates/:id/validate` | Wired  |
| Publish                               | `POST /admin/exam-templates/:id/publish`  | Wired  |
| Create a new version                  | `POST /admin/exam-templates/:id/versions` | Wired  |

R20–R22 (`/admin/exams`) configure one exam's age limits. They are not template operations and
are not used here. An exam's status is not a template version's status.

## How a missing operation is handled

Each entry of `EXAM_TEMPLATE_ENDPOINTS` is typed `… | null`. `EXAM_TEMPLATE_CONTRACT` in
`features/exam-templates/access.ts` is derived from it:

| Path set to `null`            | Effect on the screens                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| `options`, `list` or `detail` | List shows "Exam templates are not available yet"; nothing is requested                |
| `create`                      | "Create template" disabled with "Not available yet"                                    |
| `update`                      | A draft opens read-only: "Saving a draft is not available yet."                        |
| `validate`                    | "Validate template" disabled with "Not available yet"                                  |
| `publish`                     | "Publish template" disabled with "Not available yet"                                   |
| `versions`                    | "Create new version" disabled with "Not available yet"; not offered in the list's menu |

Set a path only for an operation the backend serves. Do not add a path that is not in the
backend document.

## What the browser never does

- It never sets a status or a version number. Both are read from a response. After a save,
  validation, publication or new version the form is replaced by the returned version.
- It never counts questions. Required, available and missing counts, shortfalls by topic and
  difficulty, and "eligible for publication" are shown as the backend returned them.
- It never calculates a score, pass result, rank or percentile. The passing percentage, section
  minimum scores and the rank or percentile requirement are inputs that are stored and shown.
- It never applies navigation or timing rules. The navigation summary is explanatory text.
- It never hardcodes a category or level. Both come from `/options`. The Level 1 default
  (7 sections of 5 questions) also comes from `/options` (`defaults`), keyed by level ID.
- It never rewrites a value the administrator entered. The level default is applied only to a
  new template whose sections are untouched; otherwise it is offered as an explicit action.
- It sends only the fields of the backend schema plus `expectedUpdatedAt`.

## Rules the frontend relies on

- `allowedActions` (`edit`, `validate`, `publish`, `createVersion`) decides what is offered for a
  version. The frontend does not derive it from the status.
- A status other than `DRAFT` or `PUBLISHED` is shown as returned and treated as read-only unless
  `allowedActions.edit` is true.
- Publish is enabled only when the saved version's `validation.publishable` is true and the form
  has no unsaved changes. The backend runs the check again and may answer 422
  `EXAM_TEMPLATE_NOT_PUBLISHABLE`; the page then reloads the template and shows the new result.
- 409 `CONFLICT` on a stale `expectedUpdatedAt` and 409 `EXAM_TEMPLATE_LOCKED`: the page keeps
  the entries, stops further saves and offers "Load the latest version".
- 422 field errors use request field paths (`sections.0.topics`). They are shown on the field
  and in the error summary. Problems without a matching field are listed in the page alert.
- Mutations are never retried automatically, and a second click while a request is pending is
  ignored.

## Client-side checks

These mirror the backend rules for quick feedback (`template-model.ts`); the backend still
decides: required name, category, level, type, duration and navigation; at least one section;
whole question counts of 1 or more; marks per question above 0; a difficulty mix that is either
blank or adds up to the question count; no duplicate topics in a section; whole durations of 1
or more, a section not longer than the exam, and no rule that section durations add up to the
exam duration; a penalty above 0 when negative marking is on; a passing percentage from 0 to
100; a section minimum score not above the section's marks; rank of 1 or more; percentile above
0 and up to 100. That an `ACTUAL` template needs passing criteria is checked by the backend at
validation, not on save.

## Open questions

The business rules still to confirm are listed in `oes-backend/docs/exam-templates-api.md`
("To confirm with the business"). Two affect the screens:

1. **Topics.** The section field is free text with the question bank's topics as a hint. If the
   backend should accept only known topics on save, the field should become a multi-select.
2. **Section durations with locked sequential navigation.** If each section must then have a
   duration, the form needs that rule and the backend must enforce it.

## Not built

Creating an exam from a template, showing which exams use a version, unpublish, archive, delete
and a comparison between versions. None has a backend operation.

## Exams that follow a template version (added 2026-12-09)

- `GET /admin/exam-templates/usable-versions?categoryId&examLevelId` lists the **published,
  actual** versions an exam of that category and level may follow: `versionId`, `templateId`,
  `version`, `name`, `durationMinutes`, `sectionCount`, `totalQuestions`, `publishedAt`,
  `examCount`. It feeds the "Choose exam template" dialog on the Student categories screen.
- A template response carries `versionId`; every entry of `versions[]` carries `versionId` and
  `examCount` (exams following that version, shown as "Exams using it" in the version history).
- R20 returns `categoryId`, `examLevelId` and `templateVersion` (`versionId`, `templateId`,
  `version`, `name`, `templateType`, `status`, or `null`). R22 accepts `templateVersionId` (a
  version id, or `null` to clear). The screen sends only that field when only the template
  changed, and shows the exam as the server re-read it.
- Only a DRAFT exam can change its template; the screen hides the action otherwise and the
  backend answers 409 if it is attempted. A refused choice (400 on `templateVersionId`) keeps the
  selection and shows the backend's reason.
- An incomplete `templateVersion` in R20 is shown as "None", never guessed.
