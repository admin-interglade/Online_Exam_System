# Question bank review (Portal / Organization Admin)

Bulk import (`question-import-api.md`) saves questions as `PENDING_REVIEW`, but only `APPROVED`,
active questions may enter an exam template or an exam paper: template validation, the exam
runner's composer and the `enforce_exam_question_approved` trigger all check it. This module is
the missing step: it lists questions and moves them to `APPROVED` (or `REJECTED`). Nothing here
weakens those checks.

Routes are under `/api/v1/admin/questions`, scoped to the caller's organization (another
organization's question is 404 by id and `NOT_FOUND` inside a review batch). Standard `{ data }` /
`{ error }` envelopes. Roles: Portal Admin and Organization Admin.

| Method | Path           | Permission                            | Purpose                                             |
| ------ | -------------- | ------------------------------------- | --------------------------------------------------- |
| GET    | `/`            | `questions:read`                      | Paginated list, newest first, with filters          |
| GET    | `/options`     | `questions:read`                      | Categories, levels, topics, statuses, count/status  |
| GET    | `/:questionId` | `questions:read`                      | Detail: full text, answer key, options, review info |
| PATCH  | `/:questionId` | `questions:read` + `questions:manage` | Correct a question (see "Edits")                    |
| POST   | `/review`      | `questions:read` + `questions:review` | Approve or reject up to 500 questions               |

`questions:review` is new (migration `202612250001_question_bank_review`, granted to Portal and
Organization Admin; `docs/rbac.md`).

## List filters

`page`, `pageSize` (≤ 100), `reviewStatus` (`DRAFT | PENDING_REVIEW | APPROVED | REJECTED`),
`categoryId`, `examLevelId` (exactly that level), `usableAtLevelId` (that level **or** no level,
the exam runner's rule; ignored with `examLevelId`), `difficulty`, `topic` (one or a
comma-separated list, ≤ 20, matched trimmed and case-insensitively like the runner), `importId`
(questions created by one import), `q` (text search in the question, wildcards matched literally),
`isActive` (`true` / `false`). Items carry `stemPreview` (300 characters), `type`, `category`,
`examLevel`, `difficulty`, `topic`, `marks`, `reviewStatus`, `isActive`, `importId`, `similarity`
(set when import flagged a near-duplicate), `createdAt`, `updatedAt`.

The frontend uses `usableAtLevelId` + `topic` + `difficulty` + `reviewStatus=PENDING_REVIEW` with
`pageSize=1` to show "N matching questions are pending review" next to a template shortfall.

## Review

`POST /review` `{ questionIds: uuid[1..500] (each once), decision: 'APPROVE' | 'REJECT', reason? }`.
`reason` (≤ 500) is required to reject. One transaction; each question is `UPDATED` or `SKIPPED`
with `skipReason`:

| From              | APPROVE                    | REJECT                                    |
| ----------------- | -------------------------- | ----------------------------------------- |
| `PENDING_REVIEW`  | → `APPROVED`               | → `REJECTED`                              |
| `DRAFT`           | → `APPROVED`               | → `REJECTED`                              |
| `REJECTED`        | → `APPROVED`               | skipped `ALREADY_REJECTED`                |
| `APPROVED`        | skipped `ALREADY_APPROVED` | skipped `APPROVED_LOCKED` (deactivate it) |
| other org/unknown | skipped `NOT_FOUND`        | skipped `NOT_FOUND`                       |

The latest decision is stored on the question (`reviewed_by`, `reviewed_at`, `review_reason`; a
REJECTED question always has a reason, enforced by `ck_questions_rejected_reason`). Every update
is audited per question: `question-bank.question.approved` / `question-bank.question.rejected`.

## Edits

`PATCH /:questionId` with any of `stem`, `explanation`, `difficulty`, `topic`, `examLevelId`
(an active level of the organization, or null for every level), `marks`, `isActive`, plus the
required `expectedUpdatedAt` (the `updatedAt` you read; otherwise 409 `CONFLICT`). The answer key
and type are not editable here (re-import instead).

An **APPROVED** question may only change `isActive` (the detail's `editableFields` says so); any
other field is 409 `QUESTION_REVIEW_LOCKED`. Reason: published template versions store section
rules, not questions, and paper snapshots store content, but the exam runner and evaluation read
`stem` and `answer_key` live from `questions`, so editing an approved question could change papers
and results already in use. Deactivating only stops future draws. Audited as
`question-bank.question.updated` with the changed field names.

## Images

The detail returns `imageUrl` (an `https://` URL given at import) and `hasStoredImage` (an image
uploaded in the import ZIP). No endpoint serves stored question images yet, so the review screen
cannot show them.

## To confirm

- **Who may approve.** Both central admin roles get `questions:review`, and the importer may
  approve their own questions. A separate reviewer role or a four-eyes rule (importer ≠ approver)
  is not enforced.
- **Editing approved questions.** Refused (only activate/deactivate). An alternative is
  versioning questions (copy-on-write) so approved ones can be corrected without touching papers
  in use.
- **Approved → rejected.** Not allowed; deactivate instead. Confirm that is enough for retiring
  a wrong question already used in exams (results stay as evaluated).
- **Auto-approval on import** (`questions.import-auto-approve`, default off) skips human review
  entirely for admins with `questions:review`. Confirm it should exist at all in production.
- **Serving stored images** to reviewers (signed links like certificates) is not built.
- **Choice questions:** imports create NUMERIC questions only; the review screen shows options
  when present but there is no way to author them yet.
- **FRACTION answers** are stored as the decimal `value` (1/3 → 0.333…) with `tolerance: 0`; how
  student answers to recurring fractions are compared needs a decision in evaluation.
