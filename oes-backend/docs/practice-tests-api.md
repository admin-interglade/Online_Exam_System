# Practice tests and the daily practice limit (epic: "Start a practice test", "Configurable daily limit")

All routes are under `/api/v1`, use the standard `{ data }` / `{ error }` envelopes (camelCase) and
the session cookie. Ids are UUIDs. The student is always the signed-in session: no student id is
ever sent.

## Decisions (confirm with the team)

- **Visitors** (no account) can read `GET /practice` and **take a whole practice test**. A visitor
  must choose a category (`categoryId`; 400 without one). `POST /attempts` without a session
  creates an attempt with no student and returns a one-time **`accessToken`** (256 random bits).
  Only its SHA-256 is stored. Every later call for that attempt (`GET`, `begin`, `answers`,
  `submit`, `result`, `review`) must send it as the **`X-Practice-Token`** header. A missing or
  malformed token is 401, a well-formed wrong one is 404 (same as an unknown id), and a signed-in
  session always wins over the header (so a student never opens a visitor's attempt, nor the
  reverse). Staff accounts cannot practise (403). A visitor attempt is never resumed by
  category: the browser keeps the attempt id and token. A visitor attempt has no student, school
  or dashboard entry, and like every practice attempt it never reaches exam results or rankings.
- **Visitors are not restricted by the students' daily limit.** Neither the default limit nor a
  category override applies to them. They are unrestricted **unless an administrator explicitly
  configures** the system setting `practice.visitor-daily-limit` (System Settings screen; **0 =
  no limit, the default**). When set, the allowance is counted per **network address** (hash of
  the address, never the address), so a school or office behind one address shares it, and the
  same 429 `DAILY_PRACTICE_LIMIT_REACHED` is returned. Without a limit the create response carries
  `dailyLimit`, `attemptsUsedToday` and `remainingAttempts` as `null`. Independently of any daily
  limit, visitor starts are burst-limited (10 per minute per address) as abuse protection.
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

`startBlockedReason`: `STUDENT_ACCOUNT_REQUIRED` (signed in as staff), `SIGN_IN_REQUIRED` (no longer returned),
`NO_CATEGORY`, `DAILY_LIMIT_REACHED`, `NOT_ENOUGH_QUESTIONS`, or `null`. For visitors and staff every
limit field and `activeAttemptId` is `null` (`audience: "VISITOR"`); a visitor has `canStart: true` once
`categoryId` names an active category with enough questions, and `NO_CATEGORY` without one. A student's `GET /practice` for
another student's category is `403`.
`resetAt` carries the zone offset (`+05:30`).

### POST `/attempts` (students and visitors)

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

`accessToken` is `null` for a student and the visitor's secret (shown once) for a visitor.
`NUMERIC` questions have `options: []` (the student types a number such as `12`, `-7`, `0.25`,
`1/2`). No answer keys or explanations. Errors: 400 invalid body, 401, 403 (not a student), 404
category, **422** `INSUFFICIENT_QUESTIONS`, **429** `DAILY_PRACTICE_LIMIT_REACHED` with
`error.details = [{ field: "dailyLimit", issue: "5" }, { field: "attemptsUsedToday", issue: "5" },
{ field: "resetAt", issue: "2026-10-30T00:00:00+05:30" }]`.

### GET `/attempts/:id`

`{ attemptId, testType, categoryId, status, totalQuestions, durationSeconds, timePerQuestionSeconds,
currentQuestionIndex (0-based), remainingSeconds, questionRemainingSeconds, beganAt, answers: [{
questionId, action: "ANSWER"|"SKIP", selectedOptionId, answerText }], questions }` — `questions`
(no keys) only while `CREATED` / `IN_PROGRESS`. Resuming the runner = this call. Another student's
id → 404. `questionRemainingSeconds` is the current question's time left from `question_started_at`
(server clock), so a reload resumes the question clock instead of restarting it; null when
questions are untimed or the attempt is not in progress.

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
Migration `202612090003`: `practice_attempts.student_id` is optional; `visitor_token_hash` (unique) and
`visitor_key_hash` exist exactly when there is no student (check `ck_practice_attempts_owner`).
Audit: `practice.attempt.created`, `practice.attempt.completed`, `practice.limit.updated`.

## Not built / follow-ups

- Per-category admin screens for the test shape (question count,
  seconds per question, proctoring are table columns with built-in defaults, edited by SQL today).
- An approval step for imported questions (questions must be `APPROVED` to be drawn).
- Per-question time is enforced by the client; the server enforces the overall deadline.

## Scorecard, review and previous results (ticket "View practice test results and review answers")

Additive to the endpoints above (existing fields keep their names and meaning).

**Scoring.** Practice has **no negative marking** and no sections. Every question carries its
`questions.default_marks`; a correct answer earns them, anything else 0. `score` = marks earned,
`totalMarks` = marks of all questions of the attempt, `scorePercentage` = `score / totalMarks ×
100` (2 decimals). Both are **stored when the attempt is finalized** (`practice_attempts.score`,
`total_marks`, `practice_attempt_questions.marks_awarded`) and read back, never recomputed.
Attempts finalized before migration `202612090004` have no stored marks: they read as
`score = correctCount`, `totalMarks = totalQuestions` (one mark per question).

**Counts (corrected).** `answeredCount` = questions answered (the "attempted" count);
`correctCount` = answered correctly; **`incorrectCount` = answered but wrong** (it used to also
include skipped questions); **`unansweredCount` = every question not answered** (skipped or never
reached, i.e. `totalQuestions − answeredCount`); `skippedCount` = questions the student skipped
explicitly, a subset of `unansweredCount`. So `correctCount + incorrectCount + unansweredCount =
totalQuestions`.

### GET `/attempts/:id/result` (added fields)

`categoryName` (string|null), `status` (`"COMPLETED"`), `submittedAt` (same instant as
`completedAt`), `score`, `totalMarks` (numbers), `durationSeconds` (the permitted duration) and
`sectionPerformance` (always `[]` for practice: sections are not supported; the shape when
present is `{ sectionId, sectionName, totalQuestions, correctCount, incorrectCount,
unansweredCount, totalMarks, score, percentage }`). `answeredCount` is the "attempted" count.
409 `CONFLICT` until the attempt is completed, 404 for an unknown or foreign attempt, 401 for a
visitor without the secret, as before.

### GET `/attempts/:id/review` (added fields)

Top level: `status` (`"COMPLETED"`), `categoryName`, `submittedAt`, `totalQuestions`, `score`,
`totalMarks`, `scorePercentage`, and **`studyMaterials`**: materials related to the attempt's
category (see below), possibly empty. Each `items[]` entry gains: `questionNumber` (= `order`),
`isAnswered` (bool), `isCorrect` (bool|null, null when unanswered), `marksAwarded` and `maxMarks`
(numbers), `selectedAnswer` (display text of the chosen option, or the typed answer, null when
unanswered), `correctOptionId` (uuid|null; null for NUMERIC) and `studyMaterials` (always `[]`:
there is no question-to-material mapping). `outcome` stays `CORRECT | INCORRECT | SKIPPED`
(unanswered questions are `SKIPPED`). Questions are returned in the order of the attempt.
**Pagination and section filtering are not supported**: every question is returned and the
response has no `pagination` object.

**Study materials** are rows of `study_materials` that are published, belong to the attempt's
organization, are not narrowed to another school (visitors: only unrestricted ones), have no
category or the attempt's category, and no exam or exam level restriction, newest first, at most
10. Only materials with an `https` link are returned (`LINK` materials; files have no download
endpoint yet): `{ id, title, description|null, materialType, url }`. Correct answers and
explanations still never leave the server before the attempt is COMPLETED.

### GET `/student/results` (students)

Role `STUDENT` with `results:read`; always the signed-in student's own attempts (no id is
sent). Query: `testType` (`PRACTICE`, the default and the only value for now; anything else is
400), `page` (default 1), `pageSize` (default 10, max 50), `fromDate`, `toDate` (`YYYY-MM-DD`,
inclusive, the day of completion in the organization time zone; `fromDate` after `toDate` is
400). Only **COMPLETED** attempts are listed, newest first. Standard paginated envelope
(`data[]` + `meta.pagination`). Item:

```json
{ "attemptId": "uuid", "testType": "PRACTICE", "categoryId": "uuid|null", "categoryName": "Junior",
  "status": "COMPLETED", "submittedAt": "2026-10-29T14:45:00+05:30",
  "totalQuestions": 30, "correctCount": 22, "incorrectCount": 5, "unansweredCount": 3,
  "score": 22, "totalMarks": 30, "percentage": 73.33, "timeTakenSeconds": 1200,
  "autoSubmitted": false }
```

`Cache-Control: private, no-store`. Visitors have no history (their attempts are not tied to an
account). The scorecard and review of each row use the endpoints above.

## Practice history, summary and performance analytics (ticket "Practice history and performance trends")

### GET `/student/results` (extended)

New query parameters: `categoryId` (uuid; the student's completed attempts of that category),
`sortBy` (`submittedAt` default, `score`, `percentage`), `sortOrder` (`desc` default, `asc`);
anything else is 400. The response's `meta` gains **`summary`**, computed over **all** the
student's completed practice attempts that match the filters (not only the current page; the
date range and category filters apply, paging and sorting do not):

```json
{ "data": [ …items… ],
  "meta": {
    "pagination": { "page": 1, "pageSize": 10, "totalItems": 12, "totalPages": 2 },
    "summary": { "totalAttempts": 12, "averagePercentage": 74.5, "bestPercentage": 92,
                 "latestPercentage": 82, "averageTimeTakenSeconds": 1350 } } }
```

With no matching attempts `totalAttempts` is 0 and the other four are `null`. `latestPercentage`
is that of the most recently submitted attempt, whatever the sort. Item `status` is `COMPLETED`
(the ticket's `SUBMITTED`); in-progress attempts are never listed or counted. Everything is the
signed-in student's own (no student id is sent or returned).

### GET `/student/results/analytics` (new)

Role `STUDENT` with `results:read`. Query: `categoryId`, `fromDate`, `toDate` (same meaning and
validation as the history). `Cache-Control: private, no-store`. Response `data`:

```json
{ "trend": [ { "attemptId": "uuid", "submittedAt": "…", "percentage": 80, "score": 24, "totalMarks": 30 } ],
  "trendLimit": 50,
  "sectionsAvailable": false,
  "sections": [],
  "topicsAvailable": true,
  "topics": [ { "topic": "Fractions", "totalQuestions": 12, "correctCount": 7, "incorrectCount": 4,
                "unansweredCount": 1, "accuracyPercentage": 58.33, "attempts": 3,
                "level": "WEAK" } ],
  "thresholds": { "minQuestionsPerTopic": 5, "strongAccuracy": 80, "weakAccuracy": 60 },
  "studyMaterials": [ { "id": "uuid", "title": "…", "description": "…|null", "materialType": "LINK", "url": "https://…" } ] }
```

- **`trend`**: the student's most recent `trendLimit` (50) completed attempts matching the
  filters, in **chronological order** (oldest first), regardless of any history sorting. Each
  point carries the finalized score, never a recomputation.
- **Sections**: practice tests have no sections, so `sectionsAvailable` is `false` and
  `sections` is `[]` (an attempt's own `sectionPerformance` on its scorecard is also empty). The
  field exists so the screen can say so instead of inventing data.
- **Topics**: from `questions.topic` of the questions in the student's completed attempts
  (case-insensitive, trimmed; questions without a topic are not included). `topicsAvailable` is
  false when no included question has a topic (then `topics` is `[]`). Per topic:
  `totalQuestions` = questions included over all attempts, `correctCount`, `incorrectCount`
  (answered wrong), `unansweredCount` (skipped or not reached), `accuracyPercentage` = correct
  ÷ totalQuestions × 100 (2 decimals), `attempts` = attempts in which the topic appeared.
  `level`: `INSUFFICIENT_DATA` when `totalQuestions` < `thresholds.minQuestionsPerTopic` (a topic
  is **never** called weak or strong on too little data); otherwise `STRONG` (accuracy ≥
  `strongAccuracy`), `WEAK` (accuracy < `weakAccuracy`) or `AVERAGE`. Sorted weakest first
  among rated topics, then the others. `minQuestionsPerTopic` is the system setting
  `practice.analytics-min-questions` (Settings screen, default 5); the two accuracy cut-offs are
  fixed (80 and 60).
- **`studyMaterials`**: the same category-related materials as the review (published, https
  links, up to 10); there is no topic-to-material mapping, so they are not per topic.
- Practice attempts stay in their own tables: nothing here, and no practice attempt, reaches
  exam rankings or published results.

