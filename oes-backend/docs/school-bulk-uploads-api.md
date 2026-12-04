# School bulk student upload API

Backend module `src/modules/school-bulk-uploads` (prefix `/api/v1/school-admin/bulk-uploads`). A
School Admin downloads a template, uploads an Excel or CSV file, reviews a validation preview,
confirms, and follows the background job; then downloads row-level reports and re-uploads the
corrected failed rows. Covers the bulk registration story and OES-99 (validation, error report and
job history). Single registration is in [school-students-api.md](school-students-api.md).
Decision record: [ADR 0013](adr/0013-school-student-registration-and-bulk-uploads.md).

Rules marked **To confirm** are assumptions awaiting business sign-off.

## Access

Every endpoint needs role `SCHOOL_ADMIN`, `students:manage` and a school in the session. The
school comes only from the session: no route accepts a school id, strict schemas reject
`schoolId`, and another school's upload is a 404 (also as a `parentUploadId`).

## Flow

```
template → upload (READY, preview) → commit (QUEUED) → worker (PROCESSING) → COMPLETED | COMPLETED_WITH_ERRORS | FAILED
                 ↘ cancel (CANCELLED)        ↘ not confirmed in 72 h (EXPIRED)
failed-rows report → fix → upload with parentUploadId → …
```

## Endpoints

| Method | Path          | Purpose                                                              |
| ------ | ------------- | -------------------------------------------------------------------- |
| GET    | `/options`    | Limits, formats, template columns, confirm window, retention, policy |
| GET    | `/template`   | `?format=xlsx` (default) or `csv`                                    |
| GET    | `/`           | Upload history (paged)                                               |
| POST   | `/`           | Upload a file and get its preview (201); nothing is registered       |
| GET    | `/:id`        | One upload: counts, status, notifications, retries, allowed actions  |
| GET    | `/:id/rows`   | Row results (paged), `?status=` filter                               |
| POST   | `/:id/commit` | Confirm: body `{ "confirmRegistration": true }`; idempotent          |
| POST   | `/:id/cancel` | Cancel a preview (READY only)                                        |
| GET    | `/:id/report` | `?type=validation-errors                                             | results | failed-rows&format=xlsx | csv` |

### Template

- **XLSX**: sheet `Students` with the header row, one sample row, header notes, text-formatted
  cells (so mobiles and dates are not converted), and dropdowns for Grade (1–12) and Gender.
  Sheet `Instructions` explains every column, the formats and the limits.
- **CSV**: UTF-8 with a byte-order mark, header and sample row.
- Columns: Student Name, Date of Birth (`YYYY-MM-DD`), Grade, Gender, Parent/Guardian Name, Email,
  Mobile Number, Address (all required), Guardian Email, Guardian Mobile (optional). Headers are
  matched case- and punctuation-insensitively, with common aliases (`DOB`, `Class`, `Phone`, …).
  Unknown columns are ignored and listed in `ignoredColumns`.

### Upload: `POST /?fileName=…[&parentUploadId=…]`

The body is the raw file (`Content-Type` of the file or `application/octet-stream`; a JSON body is
415). Limits: 5 MiB (`BULK_UPLOAD_MAX_BYTES`) and 5,000 data rows (`BULK_UPLOAD_MAX_ROWS`).

**File checks** (422 `BULK_UPLOAD_INVALID_FILE`, `details[0].issue` gives the reason; nothing is
stored): `EMPTY_FILE`, `UNSUPPORTED_FORMAT` (not `.xlsx`/`.csv`, or not an Excel workbook / UTF-8
text), `EXTENSION_MISMATCH` (the bytes contradict the name), `UNREADABLE`, `MISSING_COLUMNS`
(each missing column listed under `file.columns`), `DUPLICATE_COLUMNS`, `NO_ROWS`, `TOO_MANY_ROWS`.
The type is detected from the bytes, never trusted from the name or header. Each rejection is
audited.

**Row validation** uses the same rules as single registration. Each row gets:

| Status      | Meaning                                                                   |
| ----------- | ------------------------------------------------------------------------- |
| `VALID`     | Will be registered on confirmation                                        |
| `INVALID`   | Field errors, the template's sample row, or no matching category          |
| `DUPLICATE` | Email or mobile used by an existing account, or by an earlier row in file |
| `REVIEW`    | Valid, but several categories match; registered with category pending     |

Issues are `{ field, code, message, severity }`, for example `dateOfBirth / INVALID_DOB`,
`email / DUPLICATE_EMAIL`, `email / DUPLICATE_EMAIL_IN_FILE`, `row / SAMPLE_ROW`,
`category / CATEGORY_NOT_FOUND`. Within a file, the first otherwise-valid row claims an email or
mobile; later rows with it are duplicates. Blank rows are skipped; row numbers are the file's
(header = row 1).

The response also reports `sameFileAs` when the identical file (SHA-256) was uploaded before by the
school, so the screen can warn about a double upload. The original file is kept in object storage
for 90 days (`BULK_UPLOAD_RETENTION_DAYS`); rows and results stay.

### Confirm and processing

`POST /:id/commit` moves `VALID` rows to `PENDING`, `INVALID` rows to `FAILED` and `DUPLICATE`
rows to `SKIPPED`, and queues the upload. A second call returns `alreadyConfirmed: true`. A preview
not confirmed within 72 hours (`BULK_UPLOAD_CONFIRM_WITHIN_HOURS`) expires.

A background worker (`BulkUploadProcessor`, enabled by `JOBS_ENABLED`, polling every
`JOBS_POLL_INTERVAL_MS`) claims queued uploads with `FOR UPDATE SKIP LOCKED`, so several instances
never process one upload twice. For each pending row it:

1. re-checks the fields (time has passed since the preview);
2. registers the student in its own transaction, marking the row `CREATED` in the same
   transaction (a unique index on upload and row makes a crash-and-retry safe);
3. sends the activation email and SMS after commit, tracked apart from creation
   (`notifications.sent/failed/pending`); activations left unsent by a crash are sent on the next
   run with a fresh link.

An account created meanwhile (for example registered by hand) makes the row `SKIPPED` as a
duplicate; any other error makes it `FAILED` with `PROCESSING_ERROR`. Valid rows succeed even when
others fail (partial success). The upload ends `COMPLETED`, `COMPLETED_WITH_ERRORS` (some rows
failed or skipped), or `FAILED` (the school became inactive, or processing failed 3 times).

### Reports: `GET /:id/report`

| Type                | Rows                                                            | Columns                                                          |
| ------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- |
| `validation-errors` | Invalid, duplicate and review rows                              | Row Number, the data, Validation Status, Category, Error Details |
| `results`           | Every row (after confirmation)                                  | Row Number, the data, Processing Status, Category, Error Details |
| `failed-rows`       | Failed and skipped rows (invalid/duplicate before confirmation) | The template columns, Original Row, Error Details                |

`failed-rows` is ready to correct and upload again: its extra columns are recognised and not
validated, and `Original Row` links each new row to the one it fixes. XLSX reports carry a summary
sheet. Cells that a spreadsheet would run as a formula are written as text. Downloads are
audited, `Cache-Control: no-store`.

### Retry failed rows

Upload the corrected file with `parentUploadId` (the parent must be `COMPLETED` or
`COMPLETED_WITH_ERRORS`, else 409). The new upload is validated again from scratch, so a student
already created by the parent is a `DUPLICATE` and is never registered twice. The parent's detail
lists its `retries`; the child shows `parent` and `parentFailedRows`.

### History: `GET /`

Query: `from`, `to` (upload date, `to ≥ from`), `status`, `q` (file name or job id such as
`BULK-1001`, partial), `page`, `pageSize`. Each item: job id, file, uploader, time, status, and
total/valid/invalid/duplicate/created/failed/skipped/pending counts. `GET /:id/rows?status=`
filters by `VALID|INVALID|DUPLICATE|REVIEW|PENDING|CREATED|FAILED|SKIPPED`.

## Errors

| Status | Code                       | When                                                                                    |
| ------ | -------------------------- | --------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_FAILED`        | Unknown query/body field (e.g. `schoolId`), bad id                                      |
| 403    | `FORBIDDEN`                | Not a School Admin with an active school                                                |
| 404    | `NOT_FOUND`                | Another school's upload, or no such upload                                              |
| 409    | `BULK_UPLOAD_STATE`        | Confirm/cancel in the wrong state; report not available; retry of an unprocessed parent |
| 413    | `PAYLOAD_TOO_LARGE`        | Body over the size limit                                                                |
| 415    | `UNSUPPORTED_MEDIA_TYPE`   | Not a file body                                                                         |
| 422    | `BULK_UPLOAD_INVALID_FILE` | The file checks above                                                                   |

## Audit events

`bulk-uploads.file.uploaded`, `.file.rejected`, `.upload.confirmed`, `.upload.cancelled`,
`.processing.completed`, `.processing.failed`, `.report.downloaded`, plus the per-student
`school-students.student.registered` (source `BULK_UPLOAD`) and `school-students.activation.*`.

## Tables (migration `202612040002`)

- `bulk_student_uploads`: job id (`BULK-` + sequence), school, uploader, file (name, format, size,
  SHA-256, storage key, purge time), status and timestamps, counts, `parent_upload_id`, worker
  lock and attempts.
- `bulk_student_upload_rows`: one row per data row: the cell values, validation status and issues,
  category, processing status, created student.

## To confirm

- Duplicate policy **SKIP** (no updates to existing students from a file).
- A row matching no category is an error in bulk (single registration saves it as pending review).
- Confirmation window 72 hours; original files kept 90 days; 5,000 rows and 5 MiB per file.
- Students created in bulk start `PENDING_PAYMENT` and get the same consent rule as single
  registration.
