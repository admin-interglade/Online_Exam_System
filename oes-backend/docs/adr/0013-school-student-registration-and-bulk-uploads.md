# 0013. School student registration and bulk uploads: shared rules, previews, background jobs

- Status: Proposed (2026-12-04). The rules marked "to confirm" in
  [school-students-api.md](../school-students-api.md) and
  [school-bulk-uploads-api.md](../school-bulk-uploads-api.md) await business sign-off.
- Context: the School Admin stories for single student registration and management, bulk
  registration by Excel/CSV, and OES-99 (bulk validation, error report and job history).

## Context

Students self-register today (`auth` registration) and Organization Admins correct them
(`student-management`, ADR 0010). School Admins now need to register their own students one at a
time or in files of up to 5,000 rows, with activation links, guardian consent, and full audit.
There was no background job infrastructure. Files carry personal data and come from spreadsheets,
so they may be malformed, mis-typed, or contain formulas.

## Decision

1. **One set of field rules.** `studentFieldsSchema` and `checkStudentFields` (module
   `school-students`) apply the self-registration rules and are used by the single form, the bulk
   preview, and the bulk worker. The bulk template's columns are defined once
   (`bulk-upload.columns.ts`) and drive the template, header matching, and reports.
2. **School from the session only.** Both modules take the school from `principal.tenant`, filter
   every query by organization and school, use strict schemas (a `schoolId` is a 400), and answer
   404 for another school's records. No new permission: `students:read`/`students:manage` plus
   role `SCHOOL_ADMIN` and a school scope.
3. **Activation reuses invitations.** A school-registered student gets an `account_invitations`
   token and sets a password through the existing accept endpoint, which now also accepts
   `PENDING_PAYMENT` accounts. Email and SMS outcomes are stored per channel, so a failed send
   never undoes a registration and can be re-sent.
4. **Guardian consent at first sign-in.** Under-18 students get a `PENDING` row in
   `guardian_consents`; the student's own session records the guardian's consent with the
   statement version, time, IP and user agent. School Admins can see the status, not give it.
5. **Corrections go through `student-management`.** School Admin edits call the same
   corrections service (history, category recalculation, audit); contact fields are editable only
   before activation.
6. **Bulk uploads are preview-then-confirm.** Upload validates every row and stores the results
   (`bulk_student_uploads`, `bulk_student_upload_rows`) and the original file; nothing is
   registered until the School Admin confirms. Previews expire after 72 hours.
7. **Background jobs.** A small `PollingWorker` runs `BackgroundJob`s that modules declare through
   `AppModule.jobs`; `server.ts` starts them when `JOBS_ENABLED` and stops them before the
   database closes. Work is claimed with `FOR UPDATE SKIP LOCKED` and a heartbeat, so a crashed
   worker's job is resumed and several instances never double-process. Tests call `runOnce()`.
8. **Row-level transactions.** Each row is registered in its own transaction that also marks the
   row `CREATED`; a unique index on (upload, row) makes retries safe. Valid rows commit even when
   others fail.
9. **Retry by re-upload.** The failed-rows report has the template's columns plus `Original Row`
   and `Error Details`; uploading it with `parentUploadId` links the jobs. Re-validation treats
   students created by the parent as duplicates, so nobody is registered twice.
10. **Files are untrusted.** Format is detected from the bytes (ZIP vs UTF-8 text); size and row
    limits apply before parsing completes; formula-like cells are neutralised in every file we
    write; files are deleted after 90 days. `exceljs` reads and writes XLSX (its `uuid`
    dependency is pinned by an npm override to a patched version).

## Consequences

- Single and bulk registration cannot drift apart; a rule change applies to both.
- The job infrastructure is reusable (school results exports, ADR 0014, use it).
- In-process workers suit one or a few instances; throughput is bounded by the poll interval and
  batch size. A dedicated queue can replace `PollingWorker` later without changing the jobs.
- Upload rows are stored as JSON; reports are rebuilt from them, so they always match the job.

## Alternatives rejected

- **Register rows during the upload request**: no preview, long requests, and a failure halfway
  leaves an unclear state.
- **All-or-nothing bulk transactions**: one bad row would block thousands of valid ones.
- **Updating existing students from a file**: risky to do silently; the duplicate policy is SKIP.
- **School Admin records consent**: consent must come from the guardian, not the school.
