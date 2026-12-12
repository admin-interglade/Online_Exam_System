# Student result view: published result, section analysis, qualification, download, re-attempt

Replaces decision 12 and the student part of "Frontend (binding)" of
[exam-evaluation-api.md](exam-evaluation-api.md). Shared contract for backend AND frontend. Envelopes
`{ data }`/`{ error }`, session cookie, UUID ids, UTC `Z`. Every route: role STUDENT, the student is the
session (no student id is ever sent), `Cache-Control: private, no-store`.

| Method | Path (under `/api/v1`)                                     | Permission      | Purpose                        |
| ------ | ---------------------------------------------------------- | --------------- | ------------------------------ |
| GET    | `/student/exam-attempts/:attemptId/result`                 | `attempts:take` | The published result           |
| GET    | `/student/exam-attempts/:attemptId/result/sections`        | `attempts:take` | Section analysis alone (lazy)  |
| GET    | `/student/exam-attempts/:attemptId/result/download`        | `attempts:take` | Official result PDF            |
| GET    | `/student/exams/level-2`                                   | `exams:read`    | Level 2 invitation (unchanged) |
| GET    | `/student/exams/level-1/reattempt-eligibility`             | `exams:read`    | Level 1 re-attempt eligibility |

## Errors (all three result routes, checked in this order)

- 401 without a session; 403 for a non-student.
- 404 `ATTEMPT_NOT_FOUND`: the attempt does not exist **or is not the student's** (no existence leak).
- 409 `ATTEMPT_NOT_ACTIVE`: the attempt is still running.
- 409 `RESULT_NOT_PUBLISHED` (`"Your result has not been published yet."`): anything that is not a PUBLISHED
  result: queued, evaluating, evaluated but unpublished, withheld, dead-lettered. The body carries no value at
  all (no marks, percentage, percentile, rank, qualification or sections). **Change:** these used to be a 200
  with `evaluationStatus: PENDING | PROCESSING | FAILED`; the frontend no longer polls.
- 409 `RESULT_DOWNLOAD_UNAVAILABLE` (download only): the organization turned downloads off.

## `GET .../result` → 200 `data`

```json
{
  "attemptId": "…",
  "exam": { "examId": "…", "name": "Online Examination", "level": "LEVEL_1", "levelName": "Level 1", "examCycle": null },
  "student": { "name": "Kavya Rao", "rollNumber": null },
  "result": {
    "totalMarks": 350, "marksObtained": 276, "percentage": 78.86, "percentile": 91.42,
    "overallRank": 42, "categoryRank": 12, "schoolRank": 3,
    "totals": { "overall": 1200, "category": 300, "school": 40 },
    "outcome": "PASS", "status": "QUALIFIED", "publishedAt": "2026-11-15T10:00:00Z", "evaluationVersion": 1
  },
  "sections": [
    { "sectionId": "section-1", "name": "Mathematical Ability", "maxMarks": 50, "marksObtained": 42, "percentage": 84,
      "correctCount": 21, "incorrectCount": 2, "unansweredCount": 2,
      "averageScore": 31.5, "topperScore": 50, "differenceFromAverage": 10.5, "differenceFromTopper": -8 }
  ],
  "qualification": {
    "status": "QUALIFIED", "nextLevel": "LEVEL_2", "nextLevelName": "Level 2", "nextExamAvailable": true,
    "message": "Congratulations! You have qualified for Level 2.",
    "nextSteps": ["Review the Level 2 exam details.", "Check the exam schedule.", "Complete registration if required."],
    "actions": { "viewNextLevel": true, "improvementPlan": false, "registerReattempt": false }
  },
  "download": { "available": true }
}
```

- All values come from the **active COMPLETED evaluation**, its `exam_rankings` row and the `results` row with
  `status = PUBLISHED`. Nothing is computed from the request.
- `examCycle` and `rollNumber` are always `null` today: there is no exam-cycle record and no roll/registration
  number yet. The UI hides them when null.
- **Section comparison.** `averageScore` / `topperScore` come from `exam_section_statistics` (migration
  `202612170001`): per exam and section position, `population`, `round(avg(score), 2)` and `max(score)` over the
  **ranking population** (the same rows as `exam_rankings`), rewritten by every ranking run in its transaction, so
  they always match the published rank/percentile. Only aggregates are stored: never a student, attempt or
  evaluation id. Differences are `marksObtained − average/top`, 2 decimals. All four are `null` before a ranking
  exists. Existing rankings were backfilled by the migration.
- **Qualification** (the finalized evaluation's decision; only presentation is added):
  - `PENDING_RANKING` → `PENDING` (no actions).
  - `NOT_QUALIFIED` → supportive message, `improvementPlan: true`, `registerReattempt` true only when the exam is
    Level 1 (sequence 1), PUBLISHED, not ended, and the student has finished fewer than `max_attempts` attempts
    (the re-attempt endpoint re-checks everything).
  - `QUALIFIED` with a next level: the level-eligibility module's invitation for the immediate next level decides
    `nextExamAvailable` (ELIGIBLE → true, otherwise false); an eligibility that was **revoked or expired** reads as
    `NOT_ELIGIBLE` with that message and no actions. `viewNextLevel: true` otherwise. Without a next level: no actions.
- `download.available`: organization setting `results.student-download` (boolean, default `true`).

## `GET .../result/sections` → 200 `data`

`{ "attemptId": "…", "sections": [ …same objects as above… ] }`. Same checks as the result.

## `GET .../result/download` → 200 `application/pdf`

`Content-Disposition: attachment; filename="result-<exam>-<level>.pdf"`, `X-Content-Type-Options: nosniff`.
Rendered on demand with pdfkit from **the same view object** the result route returns (nothing stored, no storage
URL ever exists, so the PDF can never differ from the page). Built-in Helvetica (Latin-1), like the receipts.

## `GET /student/exams/level-1/reattempt-eligibility` → 200 `data`

The exam of the student's most recently finished Level 1 attempt, evaluated with the same checks as
`GET /student/exams/:examId/eligibility`:

```json
{
  "eligible": true, "reason": null, "message": "You can re-attempt this exam after paying the re-attempt fee.",
  "exam": { "examId": "…", "name": "…", "level": "LEVEL_1", "levelName": "Level 1", "examCycle": null,
            "startsAt": "…", "endsAt": "…" },
  "attempts": { "used": 1, "max": 2, "remaining": 1 },
  "fee": { "required": true, "amount": 250, "currency": "INR", "paid": false }
}
```

`reason` (when not eligible), checked in this order: `NO_LEVEL_1_ATTEMPT` (then `exam`, `attempts`, `fee` are
null), `ALREADY_QUALIFIED` (latest published Level 1 result is PASS), `RESULT_NOT_PUBLISHED`,
`ATTEMPT_IN_PROGRESS`, `NO_ATTEMPTS_LEFT`, `EXAM_CLOSED` (cancelled, not open, or after the window; before the
window or outside the own slot is still eligible). The fee is the exam fee (`EXAM_FEE` payment); `paid` once it
was paid after the last finished attempt. Starting (`POST /:examId/start`) re-checks everything.

## Frontend (`oes-frontend/src/features/student-exam-result/`)

- `/app/student/exam-attempts/:attemptId/result`: summary cards (exam, student, marks / maximum, percentage,
  percentile, publication date), the three rank cards, section cards with the you / average / topper bars,
  qualification with next steps and only the actions the backend allows, and Download result (hidden when not
  available, disabled while running). `409 RESULT_NOT_PUBLISHED` → "Your result has not been published yet." with
  Back to Dashboard and Check again; nothing else of the result is shown. Sections are read from `/result/sections`
  only when the result arrives without a `sections` key.
- "View Level 2 details" → `/app/student/level-2` (existing page, `GET /student/exams/level-2`).
- "Register for re-attempt" → `/app/student/exams/level-1/reattempt` (this endpoint), which hands over to the exam
  details page `/app/student/exams/:examId`, where the fee is paid and the attempt started.
- "View improvement plan" → `/app/student/results` (practice history with strong/weak topics). **There is no
  dedicated improvement-plan page or API yet.**

## Not built

Exam cycles and roll/registration numbers (fields reserved, always null), a dedicated improvement plan, a minimum
population before showing averages/top scores (with 2 candidates the top score is the other candidate's score),
non-Latin characters in the PDF, a per-download audit event.
