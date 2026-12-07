# Practice tests and the daily practice limit (epic: "Start a practice test", "Configurable daily limit")

All routes are under `/api/v1`, use the standard `{ data }` / `{ error }` envelopes (camelCase) and
the session cookie. Ids are UUIDs. The student is always the signed-in session: no student id is
ever sent.

## Decisions (confirm with the team)

- **Visitors** can read `GET /practice` (configuration only, no limit fields) but **cannot start**
  an attempt: `POST /attempts` needs a signed-in student (401 otherwise). Anonymous attempts would
  need their own ownership design.
- **Only `testType: "PRACTICE"`** is accepted on `/attempts`; the daily limit never touches exam
  attempts (`exam_attempts`). Practice attempts live in `practice_attempts` and **never feed
  rankings or published results**.
- **"Started" = created.** An attempt counts toward the daily limit the moment `POST /attempts`
  creates it (reserved atomically under a per-student lock), not when it is completed. A student's
  unfinished `CREATED` / `IN_PROGRESS` attempt for the same category is **returned again** (200,
  `resumed: true`) instead of consuming another try, which also makes a double click or a retry
  harmless. The day is the calendar day in the organization time zone
  (`PUBLIC_SITE_TIME_ZONE`); `resetAt` is the next midnight there.
- **Limits.** Default = system setting `practice.daily-limit` (System Settings screen, no
  deployment; built-in fallback 10). A category can override it (`practice_test_config`), set from
  `PUT /admin/exams/:id` (`practiceDailyLimit`, `practiceLimitEnabled`); the override applies to the
  exam's **category** (all exams of that category). `0` means "no practice tests allowed" for that
  category; turn the override off with `practiceLimitEnabled: false` (falls back to the default).
- **Test shape** (per category row, else built-in 30 questions, 15 s each): `totalQuestions`,
  `timePerQuestionSeconds`, `durationSeconds` (= total × per question unless set), proctoring off.
- **Question pool:** questions of the category that are active, `review_status = APPROVED`, of type
  `SINGLE_CHOICE` / `TRUE_FALSE` (with options, exactly one correct) or `NUMERIC` (imported
  questions: the student types the answer). Fewer than `totalQuestions` available → 422.
- **Sequential runner:** one question at a time, in order. Answers/skips are accepted only for the
  current question; going back is refused (409). The overall deadline is `beganAt + durationSeconds`
  on the server clock; past it the attempt is finalized automatically (unanswered = incorrect).
- Correct answers and explanations appear only in `/review` after completion.

## Endpoints

### GET `/practice?categoryId=<uuid>&testType=PRACTICE` (public; session optional)

`categoryId` defaults to the student's own category. Response `data`:

```json
{
  "testType": "PRACTICE",
  "categoryId": "…|null",
  "categoryName": "Junior|null",
  "audience": "STUDENT",
  "totalQuestions": 30,
  "durationSeconds": 450,
  "timePerQuestionSeconds": 15,
  "proctoringEnabled": false,
  "canStart": true,
  "startBlockedReason": null,
  "defaultDailyLimit": 10,
  "dailyLimit": 5,
  "attemptsUsedToday": 2,
  "remainingAttempts": 3,
  "limitReached": false,
  "resetAt": "2026-10-30T00:00:00+05:30",
  "timeZone": "Asia/Kolkata",
  "activeAttemptId": null
}
```

`startBlockedReason`: `SIGN_IN_REQUIRED` (visitor), `STUDENT_ACCOUNT_REQUIRED` (signed in as staff),
`NO_CATEGORY`, `DAILY_LIMIT_REACHED`, `NOT_ENOUGH_QUESTIONS`, or `null`. For visitors and staff every
limit field and `activeAttemptId` is `null` (`audience: "VISITOR"`). A student's `GET /practice` for
another student's category is `403`.
`resetAt` carries the zone offset (`+05:30`).

### POST `/attempts` (students)

Body `{ "testType": "PRACTICE", "categoryId": "<uuid>|null", "sectionId": null }` (unknown fields
rejected; `sectionId` must be null/absent: sections are not supported). `201` for a new attempt,
`200` with `resumed: true` for an unfinished one. `data`:

```json
{
  "attemptId": "…",
  "testType": "PRACTICE",
  "categoryId": "…",
  "status": "CREATED",
  "totalQuestions": 30,
  "durationSeconds": 450,
  "timePerQuestionSeconds": 15,
  "proctoringEnabled": false,
  "dailyLimit": 5,
  "attemptsUsedToday": 3,
  "remainingAttempts": 2,
  "resumed": false,
  "createdAt": "…",
  "questions": [
    {
      "questionId": "…",
      "order": 1,
      "type": "SINGLE_CHOICE",
      "text": "…",
      "options": [{ "optionId": "…", "text": "…" }]
    }
  ]
}
```

`NUMERIC` questions have `options: []` (the student types a number such as `12`, `-7`, `0.25`,
`1/2`). No answer keys or explanations. Errors: 400 invalid body, 401, 403 (not a student), 404
category, **422** `INSUFFICIENT_QUESTIONS`, **429** `DAILY_PRACTICE_LIMIT_REACHED` with
`error.details = [{ field: "dailyLimit", issue: "5" }, { field: "attemptsUsedToday", issue: "5" },
{ field: "resetAt", issue: "2026-10-30T00:00:00+05:30" }]`.

### GET `/attempts/:id`

`{ attemptId, testType, categoryId, status, totalQuestions, durationSeconds, timePerQuestionSeconds,
currentQuestionIndex (0-based), remainingSeconds, beganAt, answers: [{ questionId, action:
"ANSWER"|"SKIP", selectedOptionId, answerText }], questions }` — `questions` (no keys) only while
`CREATED` / `IN_PROGRESS`. Resuming the runner = this call. Another student's id → 404.

### POST `/attempts/:id/begin`

`CREATED → IN_PROGRESS`, starts the server timer. Repeating it returns the running attempt.
`{ attemptId, status, currentQuestionIndex, remainingSeconds, beganAt }`. 409 if already finished.

### POST `/attempts/:id/answers`

Body `{ "questionId", "action": "ANSWER"|"SKIP", "selectedOptionId"?: uuid, "answerText"?: string }`
(ANSWER needs exactly the field matching the question type; SKIP needs neither). Response
`{ nextQuestionIndex, remainingSeconds, finished }`. 409: not in progress / expired / not the current
question / already answered. 400: option not of this question, wrong answer shape.

### POST `/attempts/:id/submit`

Finalizes (unanswered count as incorrect) and is idempotent. `{ attemptId, status: "COMPLETED",
resultAvailable: true }`.

### GET `/attempts/:id/result` (COMPLETED only; 409 otherwise)

`{ attemptId, testType, categoryId, totalQuestions, answeredCount, skippedCount, unansweredCount,
correctCount, incorrectCount, scorePercentage, timeTakenSeconds, completedAt, autoSubmitted }`.

### GET `/attempts/:id/review` (COMPLETED only)

`{ attemptId, items: [{ order, questionId, type, text, options: [{ optionId, text, isCorrect }],
selectedOptionId, answerText, correctAnswer, outcome: "CORRECT"|"INCORRECT"|"SKIPPED",
explanation }] }` (`unanswered` questions are `SKIPPED`).

### PUT `/admin/exams/:id` (extension of R22) and GET `/admin/exams/:id`

Adds `practiceDailyLimit` (integer 0–1000) and `practiceLimitEnabled` (boolean). They set the
override of the exam's category; `GET` returns both (`practiceDailyLimit: null`,
`practiceLimitEnabled: false` when no override). Changes apply immediately (no cache).

## Tables (migration `202612070003`)

`practice_test_config` (per category), extended `practice_attempts`, `practice_attempt_questions`.
Audit: `practice.attempt.created`, `practice.attempt.completed`, `practice.limit.updated`.

## Not built / follow-ups

- Anonymous (visitor) attempts; per-category admin screens for the test shape (question count,
  seconds per question, proctoring are table columns with built-in defaults, edited by SQL today).
- An approval step for imported questions (questions must be `APPROVED` to be drawn).
- Per-question time is enforced by the client; the server enforces the overall deadline.
