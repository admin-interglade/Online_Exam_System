# Bulk question import — frontend contract

**Source:** ticket "Content Author — bulk upload questions from an Excel/CSV template". Page:
`/app/question-bank/bulk-import` (sidebar "Question import"). The route needs `questions:read`
and `questions:manage`. The backend must authorize every call, validate the file's contents,
detect duplicates, protect against ZIP path traversal and unsafe image URLs, and enforce the
review workflow; the browser only checks a file's name and size for quick feedback.

## What is wired today

Wired to oes-backend `modules/question-import` (`/admin/question-imports`, Portal Admin and
Organization Admin with `questions:read` + `questions:manage`). Paths live in
`services/endpoints/question-import-endpoints.ts`; the wire format is read only in
`services/question-import/question-import-service.ts`.

| Call                                                   | Request                                               | Response                                               |
| ------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------ |
| `GET /admin/question-imports/template?format=`         | `xlsx` (default) or `csv`                             | Attachment                                             |
| `POST /admin/question-imports/preview`                 | multipart `file` (.xlsx/.csv) + optional `images` ZIP | `{ data: QuestionImportResult }`, nothing saved        |
| `POST /admin/question-imports`                         | multipart `file` + optional `images`                  | 201 new import; 200 with `replayed: true` for a repeat |
| `GET /admin/question-imports/:id`                      | —                                                     | The finished import (not used by the page yet)         |
| `GET /admin/question-imports/:id/error-report?format=` | `csv` (default, used) or `xlsx`                       | Attachment                                             |

File-level problems are 413 / 415 / 422 with `details[].field` (`file`, `file.columns`,
`images`); the page shows the field names only.

**Limits** (backend `IMPORT_LIMITS`, mirrored in `QUESTION_IMPORT_CONTRACT`): file 5 MB, image
ZIP 25 MB, 1000 rows. **Accepted values:** `answer_type` INTEGER / NEGATIVE / DECIMAL / FRACTION;
`complexity` EASY / MEDIUM / HARD. **Template columns:** `category_code *`, `complexity *`,
`question_text *`, `answer_text *`, `answer_type *`, `marks *`, `explanation`,
`image_reference` (https URL or a file in the ZIP).

**Partial import:** invalid rows and exact duplicates are skipped and reported; similar
questions are imported and flagged. Imported questions are saved as `PENDING_REVIEW`.

**Idempotency:** there is no Idempotency-Key. An identical file uploaded again within 24 hours of
a successful import returns that import (`replayed: true`, HTTP 200); the page says so. After a
timeout, network failure or 5xx the page still refuses to resend the same file until the author
has checked the question bank.

## `QuestionImportResult`

| Field                           | Type                             | Notes                                    |
| ------------------------------- | -------------------------------- | ---------------------------------------- |
| `importId`                      | uuid or null                     | Null for a preview                       |
| `outcome`                       | `SUCCESS` / `PARTIAL` / `FAILED` | Stated by the backend, never derived     |
| `summary.totalRows`             | integer                          |                                          |
| `summary.importedCount`         | integer or null                  | Null for a preview                       |
| `summary.failedCount`           | integer                          |                                          |
| `summary.exactDuplicateCount`   | integer                          |                                          |
| `summary.similarDuplicateCount` | integer or null                  | Omitted from the page when null          |
| `summary.pendingReviewCount`    | integer or null                  | Omitted from the page when null          |
| `errorReportAvailable`          | boolean                          | Shows "Download error report"            |
| `replayed`                      | boolean                          | An earlier identical import was returned |
| `rows[]`                        | see below                        |                                          |

Each row: `rowNumber`, `questionText`, `category`, `complexity`, `answerType` (nullable text),
`validation` (`VALID` / `INVALID`), `duplicate` (`NONE` / `EXACT` / `SIMILAR`),
`duplicateReason`, `action` (`IMPORTED` / `SKIPPED` / `REJECTED`, null in a preview),
`reviewStatus`, and `issues[]` of `{ field, message }`.

## Not built

Import history and a question list / edit screen after import (no question bank screen yet).
R39 (`POST /admin/questions`) creates one question and is not used here.
