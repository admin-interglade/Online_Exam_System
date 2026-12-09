# Student portal APIs: dashboard (R18), profile (R8, R9), notifications

Implements the backend for the frontend contracts in `oes-frontend/docs/api-contracts/`
(`student-dashboard.md`, `student-profile.md`, `student-notifications.md`). All endpoints live under
`/api/v1`, need a signed-in **Student** (session cookie) and never accept a student id: the student is
always the session's user. Admin roles get 403. Responses are `Cache-Control: private, no-store`.

| Method | Path                                  | Guard (role STUDENT +)       | Purpose                                                    |
| ------ | ------------------------------------- | ---------------------------- | ---------------------------------------------------------- |
| GET    | `/student/dashboard`                  | `student-dashboard:view`     | R18: every dashboard widget in one response                |
| GET    | `/student/profile`                    | `students:read` (self scope) | R8: own profile                                            |
| PUT    | `/student/profile`                    | `student-profile:update`     | R9: update editable fields, returns profile                |
| GET    | `/student/profile/photo`              | `students:read`              | The file `photo.url` points to (not upload)                |
| GET    | `/student/notifications`              | `notifications:read`         | Paginated list (`page`, `limit`, `category`, `unreadOnly`) |
| GET    | `/student/notifications/unread-count` | `notifications:read`         | Bell count                                                 |
| PUT    | `/student/notifications/:id/read`     | `notifications:update`       | Mark one read (idempotent)                                 |
| PUT    | `/student/notifications/read-all`     | `notifications:update`       | Mark all read                                              |

Password change is the existing R5 `PUT /auth/change-password`; nothing new was added for it.

## R18 dashboard: where each widget comes from

| Widget               | Source and rule                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Registration         | `users.status`                                                                                                                                                                                                                                                                                                                             |
| Payment              | latest `REGISTRATION_FEE` row of `payments` → `NOT_APPLICABLE/PENDING/PROCESSING/PAID/FAILED/REFUNDED`; with no row, a `PENDING_PAYMENT` account is `PENDING`, otherwise `NOT_APPLICABLE`. `amountDue` from the payment, else the `payments.registration-fee` setting. `canPay` = account `PENDING_PAYMENT` and status `PENDING`/`FAILED`. |
| Level, qualification | Level of the latest non-cancelled registration, else the first active level. Qualification = outcome of the latest **PUBLISHED** result at that level (`PASS`→QUALIFIED, `FAIL`/`DISQUALIFIED`→NOT_QUALIFIED, none→PENDING). Never a mark calculation.                                                                                     |
| Upcoming exam        | Next `PUBLISHED`, scheduled exam of the student's category that has not ended. `windowStatus`, `startsInSeconds`, `endsInSeconds` come from the **server** clock. `canStart` = `evaluateExamEligibility` (`dashboard.rules.ts`).                                                                                                           |
| Practice             | Completed `practice_attempts` today in `PUBLIC_SITE_TIME_ZONE`; limit from setting `practice.daily-limit` (`{ "limit": n }`), default 10.                                                                                                                                                                                                  |
| Latest result        | More recent of: latest PUBLISHED exam result, latest completed practice attempt.                                                                                                                                                                                                                                                           |
| Leaderboard          | `results.rank` of the latest published exam result; participants = published results of that exam. `null` when no rank is stored. Ranks are computed when results are published, not here.                                                                                                                                                 |
| Study materials      | Published `study_materials` of the organization, narrowed by school, category, level, exam; exam- and level-specific first; max 10. Only `https` links get a `url`; stored files have none until a download endpoint exists.                                                                                                               |
| Notifications        | The user's own `notifications` plus published, unexpired `announcements` for STUDENT/ALL in the student's school (read = `null`). Unread first, newest first, max 10.                                                                                                                                                                      |

**Start Exam is advice, not a grant.** The future exam-start endpoint must call
`evaluateExamEligibility` again (exported from `modules/student-dashboard`).

Blocked reasons, first failing wins: exam not published, account not ACTIVE, not registered or
cancelled, registration awaiting payment, window not open, window closed, attempts exhausted (an
in-progress attempt can be resumed).

## R8 / R9 profile

- **Editable:** `email`, `mobile`, `parentGuardianName`, `address`, `photo { contentType, data }`.
- **Locked:** name, date of birth, grade, school (and gender, category). Sending any locked or unknown
  key returns `400 VALIDATION_FAILED` with `details[].field = body.<key>`; it is never ignored.
- **Photo:** JPEG, PNG or WebP, at most 512,000 bytes (the JSON body limit is 1 MiB; raise
  `BODY_LIMIT_BYTES` and `PHOTO_LIMITS` together for more). The file's magic bytes decide its type
  and must agree with `contentType`; the object is stored under a generated key
  (`<org>/student-photos/<uuid>.<ext>`) in private object storage with its SHA-256, then the old
  object is deleted. `photo.url` is `/api/v1/student/profile/photo?v=<timestamp>`, served with
  `nosniff`, a sandbox CSP and only to the owner. Proctoring identity matching should read
  `student_profiles.photo_storage_key` / `photo_sha256`.
- **Email / mobile change:** the new value is unique platform-wide (409 `CONFLICT`,
  `details[].field = body.email | body.mobile`) and its `*_verified` flag becomes `false`.
- **Audit:** `student-profile.updated` records the changed field names and the photo hash, never values.
- **Locked-field corrections** go through the existing admin student management; no change-request API.

## Notifications

- `category`: `PAYMENT`, `EXAM_SCHEDULE`, `RESULT`, `STUDY_MATERIAL`, `REATTEMPT_REMINDER`.
- Order `created_at desc, id desc` (stable pages). `limit` max 50. An id that is not the caller's is a 404.
- `link` is an in-app path (`/app/...`) or `null`; the table, `NotificationPublisher` and the response
  mapper all refuse external URLs.
- **Creating notifications:** call `NotificationPublisher.notify(trx, { organizationId, userId,
category, title, message, link })` from the event code (payment webhook, exam rescheduling, result
  publication, new material, re-attempt reminder job). Those modules do not exist yet, so nothing
  publishes today; announcements likewise have no admin API yet.

## Schema changes (reversible)

- `202612030001`: `practice_attempts`, `notifications`, `announcements`; partial indexes
  `ix_results_student_published`, `ix_exams_category_published_starts_at`.
- `202612030002`: photo columns on `student_profiles` (all-or-nothing check) and permissions
  `student-profile:update`, `notifications:read`, `notifications:update` (mirrored in
  `permission-matrix.ts` and `rbac.md`).

## Decisions to confirm

1. **Email/mobile change** resets verification but does not start an OTP flow (the OTP flow only
   exists before login). A student with an unverified contact may be sent to verification at next login.
2. **Parent/guardian name** is editable (not in the locked list of the ticket).
3. **Current level** is derived from the latest registration; there is no stored "current level".
4. **Leaderboard scope** is the exam of the latest result; org/school leaderboards need a rule.

## Performance (target < 2 s)

R18 runs three rounds of indexed queries (student; then 11 reads in parallel; then 4; then the
materials), about 17 small queries. **Not yet measured**: no safe database was available. To measure:
seed ~10k students with attempts, results and notifications in a disposable database, run the app
with `LOG_LEVEL=info` and request the dashboard 200 times as one student; record p50/p95 here.

| Environment    | Data volume | p50 | p95 |
| -------------- | ----------- | --- | --- |
| _not measured_ |             |     |     |

## Tests

- Unit: `tests/unit/student-dashboard-rules.test.ts`, `student-profile-rules.test.ts`.
- HTTP without a database: `tests/integration/student-portal-access.test.ts` (401, 403 for admins, no
  by-id routes, locked fields, query validation).
- PostgreSQL (`TEST_DATABASE_URL`, disposable DB): `tests/integration/student-portal.test.ts`
  (ownership, idempotent read, pagination, locked fields, photo, payment, practice limit, exam window).
  **Written but not run yet.**
