# Exam templates (Portal Admin)

Decision record: [ADR 0020](adr/0020-exam-templates.md). Frontend contract:
`oes-frontend/docs/api-contracts/exam-templates.md`. Routes are under
`/api/v1/admin/exam-templates`, need a session with `exams:read` (reads) or `exams:read` +
`exams:manage` (changes) **and** the Portal Admin or Organization Admin role, and are scoped to
the caller's organization (another organization's template is a 404). Standard `{ data }` /
`{ error }` envelopes. R20–R22 (`/admin/exams`) are unchanged and unrelated to this lifecycle.

| Method | Path               | Purpose                                                                      |
| ------ | ------------------ | ---------------------------------------------------------------------------- |
| GET    | `/options`         | Active categories and levels, accepted values, topics, defaults, limits      |
| GET    | `/usable-versions` | Published ACTUAL versions of `?categoryId&examLevelId` an exam may follow    |
| GET    | `/`                | List: `?page&pageSize&sort&q&categoryId&examLevelId&templateType&status`     |
| POST   | `/`                | Create a template as DRAFT version 1. 201                                    |
| GET    | `/:id`             | The latest version, or `?version=n`                                          |
| PUT    | `/:id`             | Save the DRAFT version (whole configuration + `expectedUpdatedAt`)           |
| POST   | `/:id/validate`    | Check the draft against the question bank; the result is stored and returned |
| POST   | `/:id/publish`     | Re-check and publish the draft                                               |
| POST   | `/:id/versions`    | Start the next version as a DRAFT copy of the latest published one. 201      |

`sort`: `name`, `createdAt`, `updatedAt` (default `-updatedAt`). `status` and the other list
filters apply to the template's latest version.

## Configuration (POST and PUT body)

```json
{
  "name": "Level 1 – Juniors",
  "categoryId": "uuid",
  "examLevelId": "uuid",
  "templateType": "ACTUAL",
  "durationMinutes": 60,
  "navigationMode": "FREE",
  "negativeMarking": { "enabled": true, "marksPerWrongAnswer": 0.25 },
  "passing": { "overallPercentage": 40 },
  "progression": { "type": "PERCENTILE", "value": 90 },
  "sections": [
    {
      "name": "Algebra",
      "questionCount": 5,
      "topics": ["Linear equations"],
      "difficultyMix": { "easy": 2, "medium": 2, "hard": 1 },
      "marksPerQuestion": 2,
      "durationMinutes": null,
      "minimumScore": 4
    }
  ]
}
```

`PUT` adds `"expectedUpdatedAt"` (the `updatedAt` last read). `validate` and `publish` take only
`{ "expectedUpdatedAt" }`; `versions` takes no body. Unknown fields are rejected. Sections are in
display order.

Values: `templateType` `PRACTICE | ACTUAL`; `navigationMode` `FREE | LOCKED_SEQUENTIAL`;
`progression.type` `NONE | RANK | PERCENTILE`; version `status` `DRAFT | PUBLISHED`.

## Response (one template version)

The configuration above, plus: `id`, `version`, `status`, `latestVersion`, `publishedVersion`,
`category` / `level` (`id`, `name`, `active`, level `sequence`), section `id` and `position`,
`totalQuestions`, `totalMarks`, `validation`, `publishedAt`, `createdAt`, `updatedAt`,
`versionId` (this version's id; an exam follows a version through it), `versions[]` (`versionId`, `version`, `status`, `examCount`, `publishedAt`, `createdAt`, `updatedAt`, newest first) and
`allowedActions` (`edit`, `validate`, `publish`, `createVersion`).

`validation` is `null` until the draft is validated, and again after every save:

```json
{
  "status": "FAILED",
  "publishable": false,
  "validatedAt": "2026-12-07T10:00:00.000Z",
  "sections": [
    {
      "position": 1,
      "name": "Algebra",
      "requiredCount": 5,
      "availableCount": 3,
      "missingCount": 2,
      "shortfalls": [
        {
          "difficulty": "HARD",
          "topics": ["Linear equations"],
          "required": 5,
          "available": 3,
          "missing": 2
        }
      ]
    }
  ],
  "errors": [{ "field": "sections.0.topics", "message": "…" }]
}
```

`errors[].field` and error `details[].field` are request paths (`sections.0.difficultyMix`,
`passing.overallPercentage`) or `null` when no single field is at fault.

## Errors

| Status | Code                            | When                                                           |
| ------ | ------------------------------- | -------------------------------------------------------------- |
| 400    | `VALIDATION_FAILED`             | Malformed or inconsistent configuration; `details[].field`     |
| 401    | `UNAUTHENTICATED`               | No session                                                     |
| 403    | `FORBIDDEN`                     | Missing permission or not a central admin                      |
| 404    | `NOT_FOUND`                     | Unknown template or version, or another organization's         |
| 409    | `CONFLICT`                      | Stale `expectedUpdatedAt`; a draft already exists (`versions`) |
| 409    | `EXAM_TEMPLATE_LOCKED`          | Save, validate or publish when the latest version is published |
| 422    | `EXAM_TEMPLATE_NOT_PUBLISHABLE` | The check at publish failed; `details` lists the problems      |

After a 409 or 422 the screen must reload the template: the stored validation and `updatedAt`
have changed.

## Rules

**Checked on every save (400):**

- Category and level exist in the organization.
- 1–30 sections; 1–200 questions per section; names ≤ 100, template name ≤ 200 characters.
- `difficultyMix` is `null` (any difficulty) or its three counts add up to `questionCount`.
- Up to 20 topics per section, no duplicates (case-insensitive). No topics means any topic.
- `marksPerQuestion` > 0, ≤ 1000, ≤ 2 decimals. `minimumScore` is 0 … the section's total marks.
- `durationMinutes` 1–1440. A section's duration, when set, is not longer than the exam. Section
  durations are **not** required to add up to the exam duration.
- `negativeMarking.marksPerWrongAnswer` is set exactly when `enabled` is true (> 0, ≤ 2 decimals).
- `passing.overallPercentage` is `null` or 0–100 (≤ 2 decimals).
- `progression`: `NONE` with `null`; `RANK` with a whole number ≥ 1; `PERCENTILE` > 0 and ≤ 100.

**Checked by validate and publish:**

- The save rules again, and that the category and level are active.
- An `ACTUAL` template has passing criteria: an overall percentage, a section minimum, or both.
- Every topic named by a section is carried by at least one eligible question.
- Each section has enough eligible questions for each required difficulty (or in total, without a
  mix) within its topics. A shortfall names the section, difficulty, topics and the numbers.
- All sections together can be filled without using a question twice.

**Eligible question:** same organization, `review_status = 'APPROVED'`, `is_active`, and
`category_id` / `exam_level_id` equal to the template's or null. `DRAFT`, `PENDING_REVIEW`,
`REJECTED` and archived questions are never counted.

**Level 1 default:** `/options` returns `defaults: [{ examLevelId, sectionCount: 7,
questionsPerSection: 5 }]` for the active level with `sequence = 1`. It is a starting point for a
new template, not a restriction.

## To confirm with the business

1. Questions without a category or level count for every template. Should only exactly
   classified questions count?
2. A question is never reused across sections of one template. Is reuse ever allowed?
3. Passing criteria are required only for `ACTUAL` templates.
4. Negative marking is one penalty per wrong answer for the whole template (not per section), and
   may exceed a section's marks per question.
5. `RANK` means "rank N or better qualifies"; `PERCENTILE` means "at or above this percentile".
   How rank, percentile and the passing percentage combine is not implemented anywhere: the
   values are stored and shown only.
6. Section durations are free apart from "not longer than the exam", also with
   `LOCKED_SEQUENTIAL` navigation.
7. Template names are not unique.
8. Several published versions can exist; the newest is `publishedVersion`. There is no
   unpublish, archive or delete.

## Audit and storage

`exam-templates.template.created | updated | validated | published | publish-refused`,
`exam-templates.version.created`. Tables `exam_templates`, `exam_template_versions`,
`exam_template_sections` (migration `202612070004`); triggers
`trg_exam_template_versions_locked` and `trg_exam_template_sections_locked` keep a published
version unchanged.

## Exams that follow a version (R20-R22)

`POST /admin/exams` accepts an optional `templateVersionId`; `PUT /admin/exams/:id` accepts
`templateVersionId` (a version, or `null` to clear). `GET /admin/exams/:id` returns
`templateVersion` (`versionId`, `templateId`, `version`, `name`, `templateType`, `status`) or
`null`. Migration `202612090001` adds `exams.template_version_id`.

- Only a **PUBLISHED**, **ACTUAL** version of the exam's own category and level can be used (400,
  `details[].field = templateVersionId`). Changing an exam's category or level while it follows a
  version re-checks the match.
- Only a **DRAFT** exam may link, change or clear its version (409 otherwise). A trigger
  (`trg_exams_template_link_locked`) enforces it for any caller, so a scheduled, published,
  closed or archived exam keeps the exact version it was configured with, even after a newer
  version is published.
- A version that exams follow cannot be deleted (foreign key RESTRICT). `versions[].examCount`
  and `/usable-versions` show how many exams follow each version.
- R21/R22 stay otherwise unchanged: the exam's own duration and marks are not copied from the
  template.

## Not built

Applying navigation,
timing, negative marking, passing and progression rules during an exam; unpublish, archive and
delete; a diff between versions.

## Violation rules

`violationRules` (nullable, optional) configures weighted events and thresholds for proctoring; Portal Admins only, never
together with `proctoringPolicy`, copied to new versions and captured by attempts at start. See
docs/proctoring-rules-api.md.
