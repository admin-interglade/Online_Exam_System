# Level 3: attendance, offline result entry/import, ranking, publication, certificates

Single source of truth for backend AND frontend. Continues [level3-api.md](level3-api.md) (read it
first: same envelopes `{ data }` / `{ error }`, session cookie, UUIDs, UTC `Z`, venues, slots,
allocations, admit cards, the signed QR token and `level3_exam_config`). Not the ticket's `success`
wrapper. Admin routes under `/api/v1/admin/exams/level-3`, `exams:manage` to mutate and `exams:read`
to read; SCHOOL_ADMIN reads only their own school's students and never mutates.

## Decisions (confirm with the business)

1. **Attendance** rows are created lazily from ACTIVE allocations (status `PENDING`, so the
   summary counts every allocation). Unique `(exam_id, student_id)`. Methods `QR_SCAN` | `MANUAL`.
   Statuses `PENDING` | `PRESENT` | `ABSENT` | `CANCELLED` (set when an allocation is cancelled).
   Venue staff are admins (no separate role): the scanner is an admin screen.
2. **Scan** verifies the level3 signed QR token (same helper), the card is the current
   PUBLISHED version of an ACTIVE allocation of `examId`, and the allocation's slot is `slotId`
   (409 `WRONG_SLOT`/`WRONG_EXAM`/`ADMIT_CARD_INVALID`). Already PRESENT → 409
   `ATTENDANCE_ALREADY_MARKED` (idempotent: no second write; the details carry the student and the
   original check-in time so the scanner can show it). A scan is only accepted on the slot's
   `examDate` (server date in the organization time zone) from the slot's reporting time minus 2
   hours until its end; outside → 409 `OUTSIDE_SCAN_WINDOW`.
3. **Manual** `PRESENT`/`ABSENT` with a reason ≥ 3 characters. Absent over a PRESENT row, or any
   change to a finalized row, needs the correction permission `level3:correct` (new; org and portal
   admins) and a reason; otherwise 403/409 `ATTENDANCE_FINALIZED`. Every change appends to
   `level3_attendance_history`.
4. **Finalize attendance** per `(examId, venueId?, slotId?)` (all optional filters; none = whole
   exam). Allowed only when every affected slot has ended (409 `SLOT_NOT_COMPLETED`). Remaining
   `PENDING` become `ABSENT` (policy `pendingAttendancePolicy` in the result config, default
   `MARK_ABSENT`, alternative `BLOCK` = refuse while any PENDING remains). Sets `finalized_at/by`.
5. **Result config** `level3_result_config` per exam (read/write `GET|PUT /results/config?examId=`):
   `maximumMarks` (default the exam's `total_marks`), `qualifyingPercentage` (default pass marks %
   of the exam, else 40), `resultEntryOpensAt/ClosesAt` (nullable = open), `tieBreaker` (`NONE` |
   `LEVEL2_SCORE` | `LEVEL2_RANK`), `winnerCount` (default 3: ranks 1..n become `FIRST`,
   `SECOND`, `THIRD`, then `RUNNER_UP` up to `runnerUpCount` default 0), `absentPolicy`
   (`EXCLUDE` default: absent students get result `ABSENT`, are not ranked), `leaderboardVisibility`
   (`NONE` | `STUDENTS` default | `PUBLIC`), `allowPartialImport` (default false), `certificateTypes`
   (`QUALIFIED` default | `WINNERS_ONLY` | `ALL_PARTICIPANTS`). Section-wise marks are not built.
6. **Results** (`level3_results`, unique `(exam_id, student_id)`): only students with a PRESENT
   attendance can have a result (409 `NOT_PRESENT`); score 0 ≤ score ≤ maximumMarks, up to 2
   decimals (400 otherwise); percentage = score / maximumMarks × 100 (2 decimals); entry window
   enforced (409 `RESULT_ENTRY_CLOSED`). Statuses `DRAFT` → `FINALIZED` → `PUBLISHED`. Saving over
   a DRAFT creates a new `version` and appends a `level3_result_history` row (previous score,
   reason none required). Saving over FINALIZED/PUBLISHED is refused 409 `RESULT_FINALIZED`
   except through the correction endpoint (below). `source`: `MANUAL` | `IMPORT`.
7. **Correction**: `PUT /results/:resultId/correct` `{ score, reason }` needs `level3:correct`,
   allowed on FINALIZED (not PUBLISHED: 409 `RESULT_PUBLISHED`; post-publication corrections are
   not built), versioned, history row, invalidates the calculated ranking (`rankingStatus` back to
   `STALE`, recalculation required before publish), audited.
8. **Finalize results** `POST /results/finalize { examId }`: requires attendance finalized for
   every slot (409 `ATTENDANCE_NOT_FINALIZED`), every PRESENT student has a DRAFT result (409
   `RESULTS_INCOMPLETE` with `details` listing up to 50 missing roll numbers), no import in a
   non-terminal state. All DRAFT → FINALIZED, read-only, `finalized_at`. Idempotent (already
   finalized → 200 `unchanged`). Absent students get result row `ABSENT` (no score) when
   `absentPolicy = EXCLUDE`.
9. **Import** (`level3_result_imports`): `GET /results/import-template?examId=` returns an xlsx
   (exceljs) with the header row `Roll Number | Application Number | Score | Remarks`, a hidden
   sheet carrying the exam id/name (so the template is tied to the exam) and a second visible
   "Instructions" sheet. `POST /results/import` multipart (`examId`, `file`; `.xlsx` only, ≤ 5 MB,
   ≤ 5000 rows, magic-byte check, never formulas: formula cells are rejected as invalid values).
   Validation is synchronous and row-level: required columns present, roll number exists in this
   exam and application number matches the same student, duplicate roll/application rows,
   numeric score in range, student PRESENT, result not FINALIZED/PUBLISHED, entry window. Import
   `status`: `VALIDATION_COMPLETED` | `VALIDATION_FAILED` (no valid row) | `PROCESSING` |
   `COMPLETED` | `FAILED`. Valid rows are held in the import row (jsonb), nothing touches results
   until confirm. `GET /results/import/:importId` returns the counts and `errors[]` (first 200,
   `{ row, field, value, message }`); `GET /results/import/:importId/errors` downloads the full
   error report as xlsx. `POST /results/import/:importId/confirm` body `{ allowPartial?: boolean
   }`: revalidates, then a single transaction writes valid rows as DRAFT (source `IMPORT`,
   `import_id`, versioned, history). With errors present and `allowPartial` false (or config not
   allowing it) → 409 `IMPORT_HAS_ERRORS`. Confirming twice returns the stored summary (200,
   idempotent). Files are not stored (`file_storage_key` null).
10. **Ranking** `POST /rankings/calculate { examId }` (only when results FINALIZED, 409
    `RESULTS_NOT_FINALIZED`): score desc, then the configured tie-breaker from the Level 2
    ranking, remaining ties share the rank (competition ranking). `categoryRank` within the
    student's category, `schoolRank` within the school, `winnerType` per config, `result`
    `QUALIFIED` (percentage ≥ qualifyingPercentage) | `NOT_QUALIFIED` | `ABSENT`.
    Idempotent; each calculation writes a new `ranking_version` and replaces the previous rows
    in one transaction. `GET /rankings?examId=&search=&categoryId=&schoolId=&page=&pageSize=`
    → `{ data: { items: [{ rank, categoryRank, schoolRank, studentId, studentName, rollNumber,
    schoolName, category, score, maximumMarks, percentage, result, winnerType }], pagination,
    summary: { ranked, qualified, rankingVersion, calculatedAt, status ('NOT_CALCULATED'|
    'CALCULATED'|'STALE') } } }`.
11. **Publish** `POST /results/publish { examId }`: needs FINALIZED results and a CALCULATED (not
    STALE) ranking; sets results `PUBLISHED`, `published_at`, publishes the leaderboard (nothing
    extra stored: it reads published rankings), creates certificate records (idempotent, unique
    `(exam_id, student_id)`), enqueues notifications (`LEVEL_3_RESULT_PUBLISHED` to students,
    `LEVEL_3_WINNER` to winners, `LEVEL_3_CERTIFICATE_AVAILABLE`, and a per-school summary), all
    idempotent via keys. Notification failures never roll back publication. A second publish
    returns 200 `unchanged`.
12. **Certificates**: the existing certificate table if one exists, else new `level3_certificates`
    (unique `(exam_id, student_id)`, `certificate_number` `L3-CERT-<year>-<6 digits>` unique,
    `certificate_type` `WINNER` | `QUALIFIED` | `PARTICIPATION`, `rank`, `winner_type`,
    `verification_token` random 32 bytes base64url, `issue_date`, `status` `ISSUED` | `REVOKED`).
    The PDF is rendered on demand (pdfkit, QR to `{base}/certificates/verify/{certificateNumber}`)
    and not stored (`document_storage_key` null). `POST /certificates/revoke` is not built.
13. **Student** (`/student/exams/level-3`): `GET /result` → before publication
    `{ published: false, message: 'Results will be available after official publication.' }`,
    after: `{ published: true, examName, rollNumber, score, maximumMarks, percentage, rank,
    categoryRank, result, winnerType, certificateAvailable }`; `GET /certificate` PDF (404 when
    none); `GET /leaderboard?examId=` (`STUDENTS` or `PUBLIC` visibility; 403 `LEADERBOARD_HIDDEN`
    for `NONE`) returns `{ items: [{ rank, studentName, schoolName, score, category, winnerType }],
    pagination }`.
14. **Public**: `GET /api/v1/public/exams/level-3/leaderboard?examId=` only when visibility is
    `PUBLIC`; student names are shortened to "First L." and no ids are returned.
    `GET /api/v1/certificates/verify/:certificateNumber` (rate limited 60/min) returns `{ valid,
    status, certificateNumber, studentName (shortened), examName, level, achievement, rank,
    issueDate }` and only that.
15. **Audit** every attendance, result, import, finalize, ranking, publish and certificate action.

## Endpoints (admin, `/admin/exams/level-3`)
- Attendance: `GET /attendance/summary?examId=&venueId=&slotId=` → `{ totalAllocated, present,
  absent, pending, attendancePercentage, finalized }`; `GET /attendance/students?examId=&venueId=
  &slotId=&search=&status=&page=&pageSize=` → `{ data: { items: [{ allocationId, studentId,
  rollNumber, studentName, applicationNumber, schoolName, venueName, examDate, slotId, startTime,
  endTime, attendanceStatus, checkInTime, method, finalized }], pagination } }`; `POST
  /attendance/scan { examId, slotId, qrToken }` → `{ studentId, studentName, rollNumber,
  schoolName, attendanceStatus: 'PRESENT', checkInTime, method: 'QR_SCAN' }`; `POST
  /attendance/manual { examId, allocationId, status: 'PRESENT'|'ABSENT', reason }`; `POST
  /attendance/finalize { examId, venueId?, slotId? }` → `{ finalizedCount, markedAbsent }`.
- Results: `GET /results/config`, `PUT /results/config`; `GET /results?examId=&venueId=&slotId=
  &schoolId=&search=&resultStatus=&page=&pageSize=` → `{ data: { items: [{ studentId, rollNumber,
  studentName, schoolName, attendanceStatus, maximumMarks, score, percentage, resultStatus
  ('PENDING'|'DRAFT'|'FINALIZED'|'PUBLISHED'|'ABSENT'), resultId, version, remarks }], pagination,
  summary: { eligible, entered, pending, finalized, published, rankingStatus } } }`; `GET
  /results/:studentId?examId=` (the ticket's detail); `POST /results { examId, studentId, score,
  remarks? }` → `{ studentId, score, percentage, resultStatus: 'DRAFT' }`; `PUT
  /results/:resultId/correct`; the import endpoints; `POST /results/finalize`; `POST
  /rankings/calculate`; `GET /rankings`; `POST /results/publish`; `GET /certificates?examId=`
  (admin list: number, student, type, status).

## Storage
Migration `202612180001_level3_results`: `level3_attendance`, `level3_attendance_history`,
`level3_result_config`, `level3_results`, `level3_result_history`, `level3_result_imports`,
`level3_rankings`, `level3_certificates` (or reuse an existing certificates table), the new
permission `level3:correct`.

## Not built
Section-wise marks, post-publication corrections, certificate revocation/reissue, stored files
(import files, PDFs), SMS/WhatsApp, a standalone venue-staff app (the scanner is an admin web
screen using the device camera where the browser supports it, with a paste-token fallback).

## Changes during implementation
(agents append deviations here)

- **Where it lives.** Module `src/modules/level3-results` (admin, student, public and certificate
  verification routes), migration `202612180001_level3_results`, permission `level3:correct`
  (Organization and Portal Admin) in the permission matrix, the RBAC seed migration and
  `docs/rbac.md`. The Level 3 module only gained re-exports (`level3/index.ts`).
- **Errors.** New codes (all 409 unless noted): `ATTENDANCE_ALREADY_MARKED` (details carry
  `studentName`, `rollNumber`, `checkInTime`), `CORRECTION_REQUIRED` (**403**; used both for a
  finalized record and for PRESENT to ABSENT without `level3:correct`, instead of the contract's
  "403/409"), `WRONG_SLOT`, `WRONG_EXAM`, `ADMIT_CARD_INVALID` (forged, unknown, superseded,
  cancelled or unpublished cards), `OUTSIDE_SCAN_WINDOW`, `SLOT_NOT_COMPLETED`,
  `PENDING_ATTENDANCE`, `NOT_PRESENT`, `RESULT_ENTRY_CLOSED`, `RESULT_FINALIZED`,
  `RESULT_PUBLISHED`, `RESULTS_INCOMPLETE`, `ATTENDANCE_NOT_FINALIZED`, `IMPORT_HAS_ERRORS`,
  `IMPORT_IN_PROGRESS`, `RESULTS_NOT_FINALIZED`, `RANKING_NOT_READY` (not calculated or stale),
  `LEADERBOARD_HIDDEN` (**403**).
- **Attendance.** Rows are created on the first attendance read, scan, mark or finalize of an exam
  (`PENDING`); cancelling an allocation sets its row `CANCELLED`; reallocating a student keeps a
  PRESENT mark. The scan response of `POST /attendance/manual` has the same shape as a scan. A
  student marked ABSENT who already has a result cannot be marked absent (409 `CONFLICT`).
  Finalization needs every scoped slot to have ended in the organization time zone.
- **Results.** The result table lists every active allocation (PRESENT, ABSENT and PENDING
  attendance); `resultStatus` is `PENDING` for a student without a result, `ABSENT` for an absent
  one. Absent students get a `level3_results` row with status `ABSENT` and no score when results
  are finalized. `maximumMarks` cannot change once any result was entered, and ranking rules
  (qualifying percentage, tie-breaker, winners) cannot change after publication (409
  `RESULT_PUBLISHED`); changing them after a calculation marks the ranking `STALE`.
- **Import.** Template rows are pre-filled for present students whose result is not finalized.
  A row with an identity but **no score and no remarks** is treated as an untouched template line
  and skipped (not an error); a row with remarks and no score is `Score is required.` Duplicate
  rolls or application numbers invalidate **every** row involved. Formula cells are rejected. A
  partial confirm needs `allowPartial: true` in the body **and** `allowPartialImport` in the
  settings (409 `IMPORT_HAS_ERRORS` with `details[].field = 'allowPartial'` otherwise). Import
  processing is synchronous (one transaction, up to 5000 rows), so `PROCESSING` is only a guard.
  Template/file-level problems are 400 (`details[].field = 'file'`), non-xlsx 415, over 5 MB 413.
- **Ranking.** Absent students appear in the ranking list with `rank: null`,
  `result: 'ABSENT'`. Ranks above 3 inside `winnerCount` are `RUNNER_UP`. Winners always get a
  certificate (type `WINNER`) whatever the certificate rule says. `POST /rankings/calculate`
  returns `{ rankingVersion, ranked, qualified }`; calculating after publication is 409
  `RESULT_PUBLISHED`.
- **Publication.** Returns `{ unchanged, published, certificates }`. Students get ONE in-app
  message and email: `LEVEL_3_WINNER` (position, certificate hint), `LEVEL_3_RESULT_PUBLISHED`
  (result, certificate hint) or the absent notice; the separate "certificate available" message
  is folded into these. Schools get one summary per school. Emails reuse the Level 3 email events
  (`LEVEL3_UPDATE`, `LEVEL3_SCHOOL_UPDATE`); an organization without those templates still
  publishes (the failure is logged).
- **Student/public.** `GET /student/exams/level-3/result` includes `examId`. The public
  leaderboard is `GET /api/v1/public/exams/level-3/leaderboard?examId=` (404 unless `PUBLIC` and
  published); names are `First L.` (first word and the initial of the last word). Certificate
  verification is `GET /api/v1/certificates/verify/:certificateNumber`; an unknown number is
  `valid: false, status: 'NOT_FOUND'`, a revoked one `REVOKED`. Both are rate limited 60/min.
- **Not built (as listed above):** section-wise marks, post-publication correction,
  certificate revocation/reissue endpoints, stored files; also no admin endpoint to list imports.
