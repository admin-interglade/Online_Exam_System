# R18 — Student Dashboard: response contract (proposed by the frontend)

**Status:** proposed, pending backend confirmation. The React page is built against this shape;
if the backend needs a different shape, update `src/services/student-dashboard/student-dashboard-parser.ts`
and `src/types/student-dashboard.ts` to match and keep this document in sync.

## Request

```
GET /api/v1/student/dashboard
Cookie: oes_session=…            (HttpOnly session; set by POST /api/v1/auth/login)
```

- No student id, query parameter or body. The backend derives the student from the session.
- Guard: authenticated + `student-dashboard:view` (Student role). Other roles get 403.
- Returns everything in **one** response; the frontend makes no per-widget calls.

## Response

Standard envelope `{ "data": { … } }`. **Every section is optional**: send `null` (or `[]` for
lists) when the information does not exist yet. The page then shows an empty state for that widget
only. Unknown values are treated as missing, never guessed.

```jsonc
{
  "data": {
    "registration": { "status": "PENDING_PAYMENT" }, // users.status
    "payment": {
      "status": "PENDING", // NOT_APPLICABLE | PENDING | PROCESSING | PAID | FAILED | REFUNDED
      "amountDue": { "amountMinor": 49900, "currency": "INR" }, // or null
      "canPay": true, // backend decides whether "Pay Now" is offered
    },
    "level": {
      "current": { "id": "uuid", "name": "Level 2" }, // exam_levels; or null
      "qualification": { "status": "PENDING", "updatedAt": null }, // QUALIFIED | NOT_QUALIFIED | PENDING; or null
    },
    "upcomingExam": {
      // next exam available to THIS student; or null
      "id": "uuid",
      "title": "Winter Olympiad",
      "levelName": "Level 2", // or null
      "startsAt": "2026-12-15T04:30:00Z", // exams.starts_at
      "endsAt": "2026-12-15T06:30:00Z", // exams.ends_at
      "durationMinutes": 90, // or null
      "timeZone": "Asia/Kolkata", // zone to display times in; or null
      "windowStatus": "NOT_OPEN", // NOT_OPEN | OPEN | CLOSED, from the server clock
      "startsInSeconds": 266400, // seconds from the server's now; null unless NOT_OPEN
      "endsInSeconds": null, // seconds from the server's now; null unless OPEN
      "canStart": false, // true only when OPEN and the student is eligible
    },
    "practice": { "usedToday": 3, "dailyLimit": 10, "remainingToday": 7 }, // configured limit; or null
    "latestResult": {
      // the student's own latest result; or null
      "id": "uuid",
      "title": "Practice Set 4",
      "kind": "PRACTICE", // EXAM | PRACTICE
      "percentage": 82.5, // results.percentage; null when withheld
      "outcome": "PASS", // results.outcome: PASS | FAIL | DISQUALIFIED; or null
      "status": "PUBLISHED", // results.status: PROVISIONAL | PUBLISHED (never WITHHELD)
      "completedAt": "2026-12-01T10:00:00Z",
    },
    "leaderboard": { "rank": 12, "totalParticipants": 340, "scopeLabel": "Junior category" }, // or null
    "studyMaterials": [
      // up to 10, already ranked by the backend
      {
        "id": "uuid",
        "title": "Fractions made easy",
        "description": "Short video lesson", // or null
        "category": "Mathematics", // or null
        "materialType": "VIDEO", // study_materials.material_type; or null
        "url": "https://…", // https URL or in-app path; anything else is not opened
      },
    ],
    "notifications": [
      // up to 10, most relevant first; only this student's
      {
        "id": "uuid",
        "kind": "ANNOUNCEMENT", // NOTIFICATION | ANNOUNCEMENT
        "title": "Exam timetable published",
        "message": "See the calendar for your level.", // or null
        "createdAt": "2026-12-02T09:00:00Z",
        "read": false, // or null when read tracking does not apply
      },
    ],
  },
}
```

## Rules the frontend relies on

| Topic               | Rule                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ownership           | Every section is the authenticated student's own data. Never another student's result, rank details or notifications, and no admin-audience items.                                   |
| Pay Now             | Shown only when `payment.canPay` is true **and** `status` is `PENDING` or `FAILED`. A payment redirect is never treated as success: the page refetches R18 when the student returns. |
| Start Exam          | Shown only when `windowStatus` is `OPEN` **and** `canStart` is true. The exam-start endpoint must re-check eligibility and the window.                                               |
| Countdown           | Uses `startsInSeconds` / `endsInSeconds` (server-relative), so a wrong device clock cannot shift it. At zero the page refetches R18; the backend decides the new `windowStatus`.     |
| Practice            | `dailyLimit` comes from configuration; the frontend never hard-codes it.                                                                                                             |
| Qualification, rank | Displayed as returned; the frontend never calculates them.                                                                                                                           |
| Errors              | Standard error envelope. 401 → session-expired flow; other failures → error state with retry.                                                                                        |

## Data the backend does not have yet

When this contract was written, the database had no **practice-test** model, no
**notifications/announcements** table and no **leaderboard** query. Until those exist, return
`null` / `[]` for those sections; the page already shows suitable empty states.

## Performance target

The page makes exactly one request (plus the existing session check) and its code loads as a
separate 6.7 kB (gzipped) chunk. The < 2 s target therefore depends on the R18 query time; measure
it on the backend under the agreed test data and record the result here.
