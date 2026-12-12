# Practice test and daily practice limit — frontend contract

**Source:** tickets "Start a Practice Test from Student Dashboard" and "Configurable Daily Practice
Test Limit (default 10 per student)". **Backend contract:** `oes-backend/docs/practice-tests-api.md`
(the source of truth for paths, fields and errors; this file only records how the frontend uses it).
Services: `services/practice-test/`; feature: `features/practice-test/`.

## Pages

| Path                               | Who                  | What                                                                                          |
| ---------------------------------- | -------------------- | --------------------------------------------------------------------------------------------- |
| `/practice-test`                   | Visitors (public)    | Choose a category, practice details, **Start Practice Test** (no account). No allowance shown |
| `/practice-test/:attemptId`        | Visitor, own attempt | Instructions (same screens as the student flow, in the public layout)                         |
| `/practice-test/:attemptId/run`    | Visitor, own attempt | The exam runner                                                                               |
| `/practice-test/:attemptId/result` | Visitor, own attempt | Scorecard, "Review answers", "Create a student account"                                       |
| `/practice-test/:attemptId/review` | Visitor, own attempt | Answer review (see practice-results.md)                                                       |
| `/app/practice`                    | Students             | Same page with the allowance, Start (or Resume) and the reason if off                         |
| `/app/practice/:attemptId`         | Student, own attempt | Instructions; **Begin Paper** starts the server timer                                         |
| `/app/practice/:attemptId/run`     | Student, own attempt | The exam runner                                                                               |
| `/app/practice/:attemptId/result`  | Student, own attempt | Scorecard; **Review answers** opens the review page                                           |
| `/app/practice/:attemptId/review`  | Student, own attempt | Answer review (correct answers, explanations, study materials)                                |
| `/app/student/results`             | Students             | Practice history (see practice-results.md)                                                    |

Students need the STUDENT role and `attempts:take`. These guards are for usability; the backend
authorizes every call and returns 404 for another student's attempt. The dashboard's "Start
Practice" links to `/app/practice` (`STUDENT_DESTINATIONS.practice`).

## Visitors (no account)

A visitor takes the whole test without signing in. They choose a category (from the public
categories list), start, and the backend returns a one-time `accessToken`. `visitorAttempts`
(`services/practice-test/visitor-attempts.ts`) keeps it in **sessionStorage** (this tab only, at
most 20 attempts, never in a URL or localStorage) and `practiceTestService` sends it as
`X-Practice-Token` on every call of that attempt, with `skipAuthHandling` so a visitor's 401 never
signs anybody out or redirects. A signed-in student has no stored token and uses the session.
Reopening a visitor attempt in another tab or after closing the tab fails (401/404); the screens
say it can only be reopened in the tab where it was started. The screens choose `/practice-test…`
or `/app/practice…` links from the current URL (`usePracticePaths`). Visitors are **not** subject to
the students' daily limit: they are unrestricted unless an administrator configures
`practice.visitor-daily-limit` (0 = none, the default). If one is configured and reached, the 429
message says everyone on the network shares it.

## Wired calls

`GET /practice` (info + allowance), `POST /attempts` (create or resume), `GET /attempts/:id`,
`POST /attempts/:id/begin`, `/answers`, `/submit`, `GET /attempts/:id/result`, `/review`. Nothing
else. The student is the session; no student id is sent. `POST` calls are never retried.

## Behaviour worth knowing

- **Nothing is hardcoded.** Question counts, durations, time per question, the daily limit, the
  default limit, attempts used/remaining and the reset time all come from the response.
  `resetAt` is shown in the response's `timeZone`.
- **Start** is enabled only when `canStart` is true. The reason text follows `startBlockedReason`
  (`STUDENT_ACCOUNT_REQUIRED`, `NO_CATEGORY` (a visitor must choose a category), `DAILY_LIMIT_REACHED`,
  `NOT_ENOUGH_QUESTIONS`); any other value gets a generic message. With `activeAttemptId` the page
  offers **Resume** (no new attempt, no extra try used).
- **429 `DAILY_PRACTICE_LIMIT_REACHED`** at start: the reset time is read from `error.details`
  (`resetAt`), the allowance is re-read, and the page shows the limit-reached message even though
  the button was enabled. **422** shows "not enough questions".
- **Runner:** one question at a time, forward only. The total clock is re-anchored on the server's
  `remainingSeconds` after every answer; the per-question clock sends a SKIP when it runs out; the
  last answer or the end of total time submits the test. Requests are sent one at a time (no double
  saves). A failed save keeps the student on the question with a message; a 409 reloads the attempt
  from the server. After a reload, `GET /attempts/:id` resumes at `currentQuestionIndex` with the
  server's remaining time (the per-question clock restarts at its full value).
- **No answers before the end.** Questions carry no key. The review (correct answers,
  explanations) is requested only after the result is shown and the student asks for it.
- NUMERIC questions are answered by typing `12`, `-7`, `0.25` or `1/2` (checked in the browser,
  re-checked by the backend).

## Admin: category practice limit (R22 extension)

The exam eligibility dialog (Student categories → open an exam → Edit age range) has a "Daily
practice limit" section: a switch "Override the daily practice limit for this category" and, when
on, "Practice tests per student per day" (whole number 0–1000; 0 allows no practice tests). It is
saved with `PUT /admin/exams/:id` as `practiceDailyLimit` / `practiceLimitEnabled`, **only the
fields that changed** (turning the override on also sends the limit). The limit applies to the
whole category, and the dialog says so. An exam with no age limits of its own can be saved with the
age boxes empty (the ages are then not sent). The default limit stays on the System Settings
screen (`practice.daily-limit`, data-driven from the settings catalog).

## To confirm with the backend team

1. Visitors cannot start attempts (backend decision); the visitor page is read-only.
2. The 429 body carries `resetAt` / `dailyLimit` / `attemptsUsedToday` in `error.details`, because
   the API client ignores the error `message` and extra body fields.
3. A student requesting another category via `GET /practice?categoryId` gets 403; the page never
   sends `categoryId` on load (the backend picks the student's own category) and sends the
   category the info response returned when creating the attempt.
