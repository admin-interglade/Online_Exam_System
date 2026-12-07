# Bulk question import — frontend contract

**Source:** ticket "Content Author — bulk upload questions from an Excel/CSV template". Page:
`/app/question-bank/bulk-import` (sidebar "Question import"). The route needs `questions:read`
and `questions:manage`. The backend must authorize every call, validate the file's contents,
detect duplicates, protect against ZIP path traversal and unsafe image URLs, and enforce the
review workflow; the browser only checks a file's name and size for quick feedback.

## What is wired today

Nothing reaches the network. The API specification defines no bulk-import, validation-preview,
template-download or error-report operation, and `oes-backend` has no question-bank module, so
every path in `services/endpoints/question-import-endpoints.ts` (`QUESTION_IMPORT_ENDPOINTS`) is
`null`. With the paths `null`:

| Part of the page                  | Current behaviour                                              |
| --------------------------------- | -------------------------------------------------------------- |
| Page banner                       | "Bulk import is not available yet"                             |
| Download Excel / CSV template     | Buttons shown disabled, with "Not available yet"               |
| Question file picker              | Disabled                                                       |
| Image ZIP picker                  | Not shown (`imageZip: false`)                                  |
| Validate file, Import questions   | Disabled, with the reason                                      |
| Results, summary, error report    | Never shown: they only ever render a backend response          |
| Import history                    | Not built: no backend capability exists                        |
| Question list / edit after import | Not built: there is no question bank screen yet (R38, R40–R42) |

R39 (`POST /admin/questions`) creates one question and is not used here.

## To agree with the backend team

1. **Endpoints.** Path and method for: template download (or a static file location) per
   format; validation preview, if validation is a separate step; bulk import; error report.
2. **Flow.** Is validation a separate request (preview, then import), or part of the import
   request? The page supports both: with `preview` off it shows only Import.
3. **Limits and formats.** Accepted file formats (the page assumes `.xlsx` and `.csv` from the
   ticket), maximum file size, maximum rows, maximum ZIP size. Until confirmed the page says the
   size limit is not confirmed and performs no size check (`maxFileBytes: null`).
4. **Template.** The approved file, which columns are required, and the accepted `answer_type`
   and `complexity` values. The page lists the eight ticket columns and refers to the template's
   own instructions for required columns and accepted values (`answerTypes` /
   `complexityLevels` are `null`). Note that the `questions` table uses `type`
   (`SINGLE_CHOICE` …), `stem`, `difficulty` (`EASY`/`MEDIUM`/`HARD`) and `default_marks`, and
   answer options live in `question_options`; the ticket's `answer_text` / `answer_type` columns
   need a mapping.
5. **Images.** How the ZIP is sent, how `image_reference` matches a ZIP entry, and whether
   image URLs are allowed.
6. **Duplicates.** The detection rule for exact and potentially similar questions, and the
   action taken for each (skipped or rejected).
7. **Partial imports.** Whether valid rows are imported when other rows fail.
8. **Idempotency.** How a timed-out import is resolved (idempotency key or an import-status
   endpoint). Today the page refuses to resend the same file after a timeout, network failure,
   5xx or unreadable response, and tells the author to check the question bank first.
9. **Review workflow.** The `questions` table has only `is_active`; the ticket's status values
   are `ACTIVE` / `ARCHIVED`. Draft / Pending Review needs a schema and API decision. The page
   shows whatever review status each row returns and never marks a question approved.
10. **Roles.** The permission matrix has no Content Author role; `questions:manage` belongs to
    Portal Admin and Organization Admin.
11. **Error envelope.** The API client ignores the error `message`; file-level problems should
    arrive as `details[].field` (for example `file.columns`). The page shows the field names
    only.

## Proposed wire format (not agreed)

`services/question-import/question-import-service.ts` holds a proposal so the screens could be
built and tested against a typed model. It is unreachable while the endpoints are `null`, and it
is the only file to change when the real contract is agreed.

**Request (preview and import):** `multipart/form-data` with `file` (the Excel/CSV file) and,
optionally, `images` (the ZIP).

**Response:** `{ "data": … }` with:

| Field                           | Type                             | Notes                                    |
| ------------------------------- | -------------------------------- | ---------------------------------------- |
| `importId`                      | string or null                   | Null for a preview                       |
| `outcome`                       | `SUCCESS` / `PARTIAL` / `FAILED` | Stated by the backend, never derived     |
| `summary.totalRows`             | integer                          |                                          |
| `summary.importedCount`         | integer or null                  | Null for a preview                       |
| `summary.failedCount`           | integer                          |                                          |
| `summary.exactDuplicateCount`   | integer                          |                                          |
| `summary.similarDuplicateCount` | integer or null                  | Omitted from the page when null          |
| `summary.pendingReviewCount`    | integer or null                  | Omitted from the page when null          |
| `errorReportAvailable`          | boolean                          | Shows "Download error report"            |
| `rows[]`                        | see below                        | Every row, or at least every problem row |

Each row: `rowNumber`, `questionText`, `category`, `complexity`, `answerType` (nullable text),
`validation` (`VALID` / `INVALID`), `duplicate` (`NONE` / `EXACT` / `SIMILAR`),
`duplicateReason`, `action` (`IMPORTED` / `SKIPPED` / `REJECTED`, null in a preview),
`reviewStatus`, and `issues[]` of `{ field, message }`. Row `message` text is shown to the
author as returned, so it must be safe to display.

**Error report:** downloaded as a file for `importId`. It should hold the original row number,
the question text, the field in error, the error description and the row's import result. The
page never builds this report itself.

## Switching a capability on

1. Set the agreed path in `QUESTION_IMPORT_ENDPOINTS`; the matching flag in
   `QUESTION_IMPORT_CONTRACT` (`features/question-import/access.ts`) follows it.
2. Set the confirmed limits, `imageZip`, `answerTypes` and `complexityLevels` in
   `QUESTION_IMPORT_CONTRACT`.
3. Adjust the request and `parseImportResult` in the service to the agreed format, and the
   service tests with it.
