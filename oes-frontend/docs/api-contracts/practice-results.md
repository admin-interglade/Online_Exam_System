# Practice results, answer review and practice history: frontend contract

**Source:** tickets "View practice test results and review answers" and "Practice history and
performance trends". **Backend contract:** `oes-backend/docs/practice-tests-api.md` (the source of
truth for paths, fields and errors; this file records how the screens use it). Code:
`features/practice-test/` (scorecard, review), `features/student-results/` (history, analytics),
`services/practice-test/`, `services/student-results/`, `components/charts/LineChart.tsx`.

## Screens

| Path                            | Who                       | What                                                                            |
| ------------------------------- | ------------------------- | ------------------------------------------------------------------------------- |
| `/app/practice/:id/result`      | Student, own attempt      | Scorecard                                                                       |
| `/app/practice/:id/review?q=n`  | Student, own attempt      | Answer review, one question at a time (`q` = question number, default 1)        |
| `/practice-test/:id/result`     | Visitor, own attempt      | Same scorecard (no student-only links)                                          |
| `/practice-test/:id/review?q=n` | Visitor, own attempt      | Same review                                                                     |
| `/app/student/results`          | Students (`results:read`) | **Practice history**: summary, analytics and the list (nav: "Practice history") |

Route guards are for usability only: every scorecard, review, history and analytics request is
authorized by the backend (404 for another student's attempt, 409 until submission).

## Scorecard (`GET /attempts/:id/result`)

Shows the backend's numbers only: score of total marks and percentage (with a progress bar), the
answer summary (total, attempted = `answeredCount`, correct, incorrect, **unanswered**, with
"of which N skipped" as a note), time taken against the permitted duration as `20 min 00 sec`,
the submission time and category, and the section table **only when `sectionPerformance` is not
empty** (always empty for practice). `correct + incorrect + unanswered = total`: `unansweredCount`
is every question not answered, and `skippedCount` is never added to it. 409 shows "available
after submission" and no score; 404/403 explain themselves; network and server errors offer
**Try again**; a response for another attempt id is never shown as this attempt's.

## Review (`GET /attempts/:id/review`)

Requested only on the review page (never prefetched, so correct answers are not held in the
browser during a test; a 409 shows no answers). A summary, a **question navigator** (numbers in
the original order; each state is an icon plus text: Answered correctly / Answered incorrectly /
Unanswered, the backend's `SKIPPED` outcome), Previous/Next, the current question kept in the URL
as `?q=`, the student's answer next to the correct one with text labels, marks awarded of maximum,
the explanation when present (a missing one never breaks the page), and the study materials once.
There is no paging or section filter (the API has none).

## Practice history (`GET /student/results`, `GET /student/results/analytics`)

- **Summary cards** from `meta.summary` (all matching attempts, not the page): completed, average,
  best, latest, average time. A `null` figure renders `—`.
- **Filters and sort in the URL:** `category`, `from`/`to`, `sort` (`submittedAt` | `score` |
  `percentage`), `order`, `page`, `pageSize`. Sent as `categoryId`, `fromDate`/`toDate`, `sortBy`,
  `sortOrder`. Category options come from the public categories list.
- **List:** completed attempts only; each row has labelled values and **View results** /
  **Review answers**. Empty history shows the exact message "You haven't completed any practice
  tests yet. Start a practice test to track your progress and identify areas for improvement." with
  **Start Practice Test**, and no summary or analytics.
- **Analytics** (own loading skeleton and error with Try again, so a failure never hides the
  list; the request follows the filters only; refetched on window focus and when a practice
  attempt is submitted, because `useSubmitPracticeAttempt` invalidates `['student', 'results']`):
  - **Score progression:** `LineChart` of `trend` in the order sent (never re-sorted by the list
    sort); hover, focus or tap shows date, percentage and score of total; every point is
    keyboard-focusable with a text name; the same values are a table that screen readers always
    have and a "Show data table" toggle reveals. Fewer than 2 points: "Complete at least 2
    practice tests to see a trend."
  - **Section-wise:** the note "Section-wise performance is not available for practice tests."
    (entries are listed only if the backend ever sends some).
  - **Topic-wise:** table with counts, an accuracy bar plus number and a text rating (Strong /
    Average / Needs improvement / Not enough data), the weak topics under "Topics that may need
    improvement", and the thresholds sentence from `thresholds`. `topicsAvailable: false` shows
    "Topic-level analytics are not available yet. More completed practice tests with topic data
    are required."
  - **Study materials:** same list as the review.

## Links and safety

A study material opens only if `safeHttpsUrl` (`utils/safe-url.ts`) accepts it: an absolute
`https:` URL with a host and no credentials, opened in a new tab with `rel="noopener noreferrer"`.
Anything else is listed without a link. Study materials, a missing explanation and a missing
section list never stop a page from loading.

## Contract gaps worth confirming

- `GET /student/results/analytics` does not define the entry shape of `sections`; only a name and
  an optional accuracy are read, and entries are skipped when unreadable.
- The history offers `percentage` as a third sort besides submitted date and score.
