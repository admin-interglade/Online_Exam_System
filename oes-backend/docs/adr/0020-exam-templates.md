# 0020. Exam templates: versioned snapshots, server-side question bank check, locked versions

- Status: Proposed (2026-12-07). The rules marked "to confirm" in
  [exam-templates-api.md](../exam-templates-api.md) await product sign-off.
- Context: the Portal Admin story "Configure exam templates for categories and levels". It covers
  sections, question counts, difficulty mix, topics, marks, duration, navigation, negative
  marking, passing and progression criteria, question bank validation, publishing and versioning.

## Context

The API specification has R20–R22 (`/admin/exams`) and nothing for templates. An exam row holds
one duration, total marks and pass marks; it has no sections, navigation rule, negative marking,
section cut-offs or progression criteria, and its status (`DRAFT`, `SCHEDULED`, `PUBLISHED`, …)
describes the exam's schedule, not a configuration version. Stretching R20–R22 to carry templates
would have changed a confirmed contract and mixed two lifecycles.

A published template must stay exactly as it was for the exams that use it, while administrators
keep improving it. The question bank changes independently (imports arrive as `PENDING_REVIEW`,
questions are archived), so "there were enough questions when I looked" is not a guarantee.

## Decision

1. **A separate module and resource**, `/api/v1/admin/exam-templates`, guarded by the existing
   `exams:read` / `exams:manage` permissions plus a central admin role. R20–R22 are unchanged.
2. **A version is a complete snapshot.** `exam_templates` is only the identity;
   `exam_template_versions` holds the whole configuration (name, category, level and type
   included) and `exam_template_sections` its ordered sections. Reading version 1 after version 2
   was published returns version 1 exactly as it was published.
3. **Two statuses, on the version:** `DRAFT` and `PUBLISHED`. They are not exam statuses and are
   never mapped to them. A template has at most one draft (partial unique index).
4. **Publishing re-runs the check.** `POST /:id/publish` validates the configuration and counts
   the question bank inside the publishing transaction. A stored validation result is only for
   display; it is discarded on every save and is never trusted for publishing. A failed check is
   stored and answered with 422 `EXAM_TEMPLATE_NOT_PUBLISHABLE`.
5. **Only eligible questions count:** `review_status = 'APPROVED'`, `is_active`, same
   organization, and classified for the template's category and level or not classified. Topics
   are matched ignoring case. A question is used in one section only, so sections that draw on
   the same questions are checked together (maximum flow), not just one by one.
6. **Published versions are locked in the database.** Triggers refuse any update or delete of a
   `PUBLISHED` version and any change of its sections. The API answers 409
   `EXAM_TEMPLATE_LOCKED` before reaching them.
7. **Changes go through a new version.** `POST /:id/versions` copies the latest published version
   into the next draft, server-side. The client never chooses a version number.
8. **Optimistic concurrency.** Save, validate and publish carry `expectedUpdatedAt`; a stale value
   is a 409 and the screen reloads.
9. **The backend says what is allowed.** Responses carry `allowedActions`
   (`edit`, `validate`, `publish`, `createVersion`), so screens do not derive the lifecycle.

## Consequences

- R20–R22 keep their meaning and gain one optional field, `templateVersionId` (2026-12-09,
  migration `202612090001`). An exam follows one published ACTUAL version of its own category
  and level, chosen while the exam is a DRAFT and frozen afterwards by a trigger, so historical
  exams keep their version. The exam's duration and marks are not copied from the template.
- The availability check is a count, not a reservation: questions can be archived after a
  template is published. The exam-generation step must check again.
- Whole-configuration saves are simple and atomic but replace every section row, so section ids
  are not stable across saves. Validation results therefore refer to sections by position.
- Unpublishing or deleting a template is not possible. If it is needed, it becomes a new status
  and a new decision.
