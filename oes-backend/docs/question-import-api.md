# Bulk question import (Content Author / Portal Admin, epic 55)

Frontend contract: `oes-frontend/docs/api-contracts/question-bulk-import.md`. Routes are under
`/api/v1/admin/question-imports`, need a session with `questions:read` + `questions:manage`
(Portal and Organization Admin; there is no separate Content Author role) and are scoped to the
caller's organization. Standard `{ data }` / `{ error }` envelopes.

| Method | Path                | Purpose                                                                |
| ------ | ------------------- | ---------------------------------------------------------------------- |
| GET    | `/template`         | `?format=xlsx` (default, with Instructions sheet + dropdowns) or `csv` |
| POST   | `/preview`          | Check a file row by row. Saves nothing. 200                            |
| POST   | `/`                 | Import. 201 (200 with `replayed: true` for an identical repeat)        |
| GET    | `/:id`              | A finished import with its rows (resolves a timed-out upload)          |
| GET    | `/:id/error-report` | `?format=csv` (default) or `xlsx`                                      |

**Request (preview and import):** `multipart/form-data` with `file` (.xlsx or .csv), optional
`images` (ZIP) and, on import only, optional `autoApprove` (`"true"` / `"false"`, default false;
see "Review workflow"). **Response:** the shape in the frontend contract: `importId` (null for preview),
`outcome` (`SUCCESS` / `PARTIAL` / `FAILED`), `summary`, `errorReportAvailable`, `replayed`,
`rows[]` (`rowNumber, questionText, category, complexity, answerType, validation, duplicate,
duplicateReason, action, reviewStatus, issues[{field,message}]`). In a preview `action`,
`importedCount`, `pendingReviewCount` are null.

**File-level problems** (nothing saved): `413` file or ZIP too large, `415` not xlsx/csv/zip or
name and contents disagree, `422` missing columns, no rows, too many rows, unsafe ZIP. The
field is in `details[].field`: `file`, `file.columns`, `images`.

## Decisions (confirm with the team)

- **Template columns:** `category_code` (also accepts `category_id` / `category`: a code or the
  category id; must be an active category), `complexity` (EASY, MEDIUM, HARD), `question_text`,
  `answer_text`, `answer_type`, `marks`, optional `explanation`, `image_reference`, `topic`
  (≤ 100 characters; template sections can draw by topic) and `exam_level_code` (also `exam_level`,
  `level`, `level_code`: an active level's code, name or id; empty = usable at every level). Required
  columns are starred. Example rows start with `[EXAMPLE]` and are ignored. The CSV template has
  no instructions sheet.
- **Mapping to `questions`:** `type = NUMERIC`, `stem`, `difficulty`, `default_marks`,
  `explanation`, `category_id`, `topic`, `exam_level_id`, and `answer_key = { answerType, text, value, numerator?,
denominator?, tolerance: 0 }`. Answer rules: INTEGER `12`, NEGATIVE `-7`, DECIMAL `0.25`,
  FRACTION `1/2` (denominator not 0). Marks > 0, ≤ 1000, ≤ 2 decimals.
- **Review workflow:** new column `questions.review_status` (`DRAFT | PENDING_REVIEW | APPROVED |
REJECTED`, default `APPROVED` so existing questions are unchanged). Imports are
  `PENDING_REVIEW`. A database trigger refuses to add a non-APPROVED question to
  `exam_questions`; templates and the exam runner use APPROVED, active questions only. Imported
  questions are approved or rejected in the question bank (`/api/v1/admin/questions`, see
  `question-bank-api.md`). `summary.pendingReviewCount` says how many wait for review.
- **Auto-approval (`autoApprove=true`):** saves the imported questions as APPROVED (reviewer = the
  importer). Allowed only when the caller has `questions:review` **and** the organization turned on
  the `questions.import-auto-approve` setting (System settings → Question bank; default off).
  Otherwise 403 `FORBIDDEN` and nothing is saved, so the importer is never surprised by a silent
  PENDING_REVIEW import.
- **Images:** `image_reference` is an `https://` URL (stored in `metadata.imageUrl`, never
  fetched; IP literals, localhost, credentials rejected) or a file name/path inside the ZIP. ZIP
  images are verified by content (PNG/JPEG/GIF/WebP, ≤ 2 MB each) and saved to object storage
  under a generated key (`media_storage_key`). The ZIP is read in memory: path traversal,
  absolute paths, > 1000 entries or > 60 MB uncompressed are refused from the headers.
- **Duplicates** (same category only, text compared ignoring case, punctuation and spacing):
  **EXACT** = same text and complexity as an existing question or an earlier row → **SKIPPED**.
  **SIMILAR** = same text at another complexity, or ≥ 90% shared words (4+ words) →
  **IMPORTED** and flagged (`duplicate: SIMILAR`, reason in the report and question metadata) for
  the reviewer. Nothing is overwritten.
- **Partial import:** valid, non-exact-duplicate rows are saved; invalid rows are `REJECTED`.
  `failedCount` counts invalid rows only; duplicates are counted separately.
- **Idempotency:** an upload with identical file (and ZIP) checksums within 24 hours of an
  import that saved questions returns that import (`replayed: true`) instead of importing again;
  imports of one organization are serialized by a lock. After a timeout, call `GET /:id` or
  re-send the same files. Repeats cannot create duplicates either way.
- **Limits:** file 5 MB, ZIP 25 MB, 1000 rows per file.
- **Error report:** one line per issue or flagged row: `Original Row, Question Text, Field,
Error, Import Result`. Only for imports of the caller's organization (others are 404).

## Audit and storage

`questions.import.completed`, `questions.import.report.downloaded`. Tables `question_imports`,
`question_import_rows` (migration `202612070002`). Uploaded images that end up unused are
deleted; a failed deletion leaves a harmless private object.

## Not built

R38–R42 question authoring endpoints (create one question, choice questions), import history list.
