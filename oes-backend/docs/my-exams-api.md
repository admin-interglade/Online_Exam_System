# My Exams: the student's upcoming and past exams, calendar file, start and resume

Shared contract for backend AND frontend. Envelopes `{ data }`/`{ error }`, session cookie, UUID ids,
instants in UTC `Z`. Every route: role STUDENT, the student is the session (no student id is ever sent),
`Cache-Control: private, no-store`. Module `src/modules/my-exams` (read-only, owns no table); frontend
`features/my-exams/` at `/app/student/my-exams`.

| Method | Path (under `/api/v1`)                        | Permission      | Purpose                                    |
| ------ | --------------------------------------------- | --------------- | ------------------------------------------ |
| GET    | `/student/exams/my-exams`                     | `exams:read`    | Upcoming and/or past exams, paginated      |
| GET    | `/student/exams/:examId/calendar`             | `exams:read`    | iCalendar (.ics) event of an upcoming exam |
| POST   | `/student/exams/:examId/start`                | `attempts:take` | Start or resume (existing, exam-attempts)  |
| GET    | `/student/exam-attempts/:attemptId/result`    | `attempts:take` | Published result (existing, OES-78)        |
| GET    | `/student/exam-attempts/:attemptId/scorecard` | `attempts:take` | Scorecard signed link (existing, OES-79)   |

## `GET /student/exams/my-exams`

Query (all optional):

| Name        | Values                    | Notes                                                       |
| ----------- | ------------------------- | ----------------------------------------------------------- |
| `tab`       | `upcoming` \| `past`      | Omitted: the first page of **both** lists.                  |
| `page`      | integer ≥ 1, default 1    |                                                             |
| `limit`     | 1–20, default 10          | Capped at 20: each upcoming card re-runs the start checks.  |
| `level`     | level key, e.g. `LEVEL_1` | Case and `-`/space separators normalized (`level-1` works). |
| `examCycle` | `2026-27`                 | Academic year April–March in the organization's time zone.  |
| `q`         | 1–100 characters          | Exam name contains (case-insensitive, wildcards literal).   |

400 `VALIDATION_FAILED` for anything else malformed. 403 for a non-student.

```json
{
  "data": {
    "serverTime": "2026-11-13T04:30:00.000Z",
    "timezone": "Asia/Kolkata",
    "upcoming": {
      "items": [
        {
          "examId": "…",
          "examName": "Abacus Championship",
          "level": "LEVEL_1",
          "levelName": "Level 1",
          "examDate": "2026-11-15",
          "startTime": "10:00:00",
          "endTime": "11:00:00",
          "timezone": "Asia/Kolkata",
          "startAt": "2026-11-15T04:30:00.000Z",
          "endAt": "2026-11-15T05:30:00.000Z",
          "durationMinutes": 45,
          "slotLabel": null,
          "status": "UPCOMING",
          "registrationStatus": "REGISTERED",
          "eligibilityStatus": "ELIGIBLE",
          "canStart": false,
          "action": null,
          "attemptId": null,
          "message": "This exam has not started yet."
        }
      ],
      "pagination": { "page": 1, "limit": 10, "total": 1, "totalPages": 1 }
    },
    "past": {
      "items": [
        {
          "examId": "…",
          "attemptId": "…",
          "attemptNumber": 1,
          "examName": "Abacus Championship",
          "level": "LEVEL_1",
          "levelName": "Level 1",
          "examDate": "2026-09-20",
          "submittedAt": "2026-09-20T05:10:00.000Z",
          "score": 82,
          "totalMarks": 100,
          "percentage": 82,
          "resultStatus": "PUBLISHED",
          "qualificationStatus": "QUALIFIED",
          "hasResult": true,
          "hasScorecard": true
        }
      ],
      "pagination": { "page": 1, "limit": 10, "total": 1, "totalPages": 1 }
    },
    "filters": {
      "levels": [{ "level": "LEVEL_1", "levelName": "Level 1" }],
      "examCycles": ["2026-27"]
    }
  }
}
```

With `tab`, only that list's key is present. `pagination` uses the names of the ticket (`limit`, `total`)
rather than the `meta.pagination` convention (`pageSize`, `totalItems`), because the response holds two
lists. `serverTime` lets the browser align its countdown to the server clock.

### Which exams are where (rules)

- **Upcoming**: a PUBLISHED exam of the student's organization, with a schedule, whose window **for this
  student** has not closed (the end of their slot when they have one, capped by the exam's end), that they are
  registered for (registration not CANCELLED) **or** hold a live next-level eligibility for (PENDING, or
  ELIGIBLE and not expired), and that they have **not finished yet**: a running attempt keeps it here, a
  finished attempt (any status other than IN_PROGRESS) moves it to Past. Ordered by start time.
- **Past**: one row per finished attempt (kept even if the exam is later rescheduled), plus one row per
  registration whose window closed without any attempt (`resultStatus: NOT_ATTEMPTED`, `attemptId: null`).
  Newest first.
- Both lists are counted and paginated in PostgreSQL. Every query is keyed by the session's student id and
  organization: another student's or organization's exam never appears; drafts never appear.

### Upcoming state (`status`, `canStart`, `action`)

Computed from **the same checks `POST /start` runs** (`ExamAttemptsService.eligibility`, see
exam-eligibility-api.md), so the page and the start can never disagree. The consent check is ignored here:
the declaration is accepted on the exam start page.

| `status`                  | When                                                                  | `canStart` / `action`                                              |
| ------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `IN_PROGRESS`             | A running attempt exists                                              | true / `CONTINUE` when every other check passes, else false / null |
| `REGISTRATION_INCOMPLETE` | Registration, registration fee or exam fee check fails                | false / null                                                       |
| `NOT_ELIGIBLE`            | Category, level progression or attempts check fails (incl. in person) | false / null                                                       |
| `UPCOMING`                | All in order; the window (or own slot) has not opened                 | false / null                                                       |
| `LIVE`                    | All in order; the window is open                                      | true / `START`                                                     |
| `EXPIRED`                 | The window closed (rare here: such exams leave the list)              | false / null                                                       |

`registrationStatus`: `REGISTERED` (CONFIRMED), `PENDING_PAYMENT`, `NOT_REGISTERED` (eligibility only).
`eligibilityStatus`: `ELIGIBLE`, `PENDING` (previous level's result not published), `NOT_ELIGIBLE`.
`message`: the failing check's own message when Start is not offered.

### Past result visibility

Marks, percentage and qualification come from the active COMPLETED evaluation and are returned **only when
the `results` row is PUBLISHED** (the rule of `GET …/result`); the SQL itself returns null otherwise.
`resultStatus`: `PUBLISHED`; `PENDING` (submitted, not published, **including withheld**, exactly like the
result API's 409 `RESULT_NOT_PUBLISHED`); `NOT_AVAILABLE` (abandoned or disqualified attempt without a
published result); `NOT_ATTEMPTED`. `qualificationStatus`: `QUALIFIED`, `NOT_QUALIFIED`, `PENDING`
(ranking pending). `hasResult` = published; `hasScorecard` = published and the organization setting
`results.student-download` (default true) is on.

## `GET /student/exams/:examId/calendar`

200 `text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="level-1-abacus-championship.ics"`
(exposed to the browser through CORS), `X-Content-Type-Options: nosniff`.

- 404 `NOT_FOUND`: unknown exam, another organization's, a draft, or one the student is neither registered
  for nor eligible for (no existence leak).
- 409 `EXAM_NOT_UPCOMING`: the exam is not PUBLISHED (cancelled, closed) or the student's window has closed.
- Audited as `my-exams.calendar.downloaded`.

One VEVENT, RFC 5545: `SUMMARY:<exam> - <level>`, `DTSTART;TZID=<org zone>` / `DTEND` (the student's slot when
they have one), a VTIMEZONE with the zone's offset at the exam (exact for zones without daylight saving such
as Asia/Kolkata), `DESCRIPTION`, `LOCATION` (online, or "in person: see your admit card" for level 3+),
a 30-minute display alarm, `SEQUENCE` = the exam's `config_version` (bumped by every edit), and a **stable
`UID`** `exam-<examId>-<sha256(studentId)[0..16]>@oes`: re-downloading after a reschedule updates the same
calendar event. The student id never appears in clear. Built only from server data; the browser never
builds an event.

## Start and resume

`POST /student/exams/:examId/start` (exam-attempts, unchanged rules) now also accepts an optional
`clientRequestId` (UUID) that is written to the `exam-attempts.started` / `start.refused` audit events. It is
not needed for safety: duplicate attempts are already impossible (per student-and-exam lock, the
`uq_exam_attempts_one_in_progress` index, and a repeated start returns the running attempt with 200).

The frontend:

- **Start Exam** (`action: START`) opens the existing exam start page `/app/student/exams/:examId`
  (instructions, declaration/consent, system check, identity verification), which then calls `POST /start`.
  Calling `POST /start` straight from the card would be refused until the consent is recorded.
- **Continue Exam** (`action: CONTINUE`) calls `POST /start` with `{ consentConfirmed: true, clientRequestId }`
  and opens the exam runner of the returned `attemptId`. Errors (e.g. 403 `EXAM_NOT_ELIGIBLE` with per-check
  reasons) are shown on the card and the list is refreshed.
- **View Result** opens the existing result page `/app/student/exam-attempts/:attemptId/result`.
- **Download Scorecard** reuses the result page's scorecard download (signed link, OES-79).

## Indexes

No migration: the queries use existing indexes — `uq_exam_registrations_exam_student`,
`ix_exam_registrations_student_created_at`, `exam_attempts (student_id, exam_id, status)`,
`uq_results_attempt_id`, `uq_exam_level_eligibilities_student_target`,
`ix_exams_organization_status_starts_at`.

## Tests

`tests/unit/my-exams-rules.test.ts`, `tests/integration/my-exams-access.test.ts` (no database: 401, 403,
validation) and `tests/integration/my-exams.test.ts` (PostgreSQL, `TEST_DATABASE_URL`). Frontend:
`features/my-exams/MyExams.test.tsx`, `my-exams-model.test.ts`, `services/my-exams/my-exams-service.test.ts`.

## To confirm

1. **Re-attempts.** An exam with a finished attempt leaves Upcoming even when attempts remain; re-attempts
   go through the existing re-attempt flow (result page → `/app/student/exams/level-1/reattempt`). Should a
   re-attempt-eligible exam stay in Upcoming instead?
2. **Withheld / disqualified results** read as `PENDING` (no reason shown), matching the result API. A
   distinct "withheld" status needs a visibility rule from the business.
3. **Exam cycle** is the interim academic-year label (`examCycleOf`, certificates module); there is no
   exam-cycle record yet.
4. **Exam time zone** is the organization's (`PUBLIC_SITE_TIME_ZONE`); exams have no zone of their own.
5. **Missed exams** (registered, window closed, no attempt) are listed in Past as `NOT_ATTEMPTED`.
