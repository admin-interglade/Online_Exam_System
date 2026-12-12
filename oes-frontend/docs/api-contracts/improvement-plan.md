# Personalised improvement plan (Student) — frontend notes

**Status:** built against the shared contract `oes-backend/docs/improvement-plan-api.md` (source of
truth for rules and decisions). The backend is built in parallel; if a shape differs, change
`src/services/improvement-plan/improvement-plan-parsers.ts` and `src/types/improvement-plan.ts`.

All endpoints: authenticated **Student**, permission `improvement-plan:view`, session only (no
student id is ever sent). Paths are under `/api/v1/student`. A plan, material or practice test of
someone else is `404 IMPROVEMENT_PLAN_NOT_FOUND`.

| Method | Path | Used by |
| ------ | ---- | ------- |
| GET | `/improvement-plan?planId=` | the page (default: the active plan) |
| GET | `/improvement-plan/plans` | "Your earlier plans" |
| GET | `/improvement-plan/progress?planId=` | "Your progress" |
| GET | `/improvement-plan/progress/history?planId=` | "Recent practice performance" |
| POST | `/improvement-plan/refresh` | Refresh my plan |
| POST | `/improvement-plan/materials/:materialId/activity` | opening a material (`OPENED`) and "Mark as done" (`COMPLETED`) |
| POST | `/practice-tests/:practiceTestId/start` | Start / Continue / Practice again |

Not called by the UI (the plan view already carries them): `/generate`, `/topics`, `/materials`,
`/practice-tests`. Their paths are in `services/endpoints/improvement-plan-endpoints.ts`.

## Responses the frontend relies on

- `GET /improvement-plan`: `{ data: PlanView }` (fields as in the shared doc). Scores are numbers
  (percentages, up to 2 decimals). `unmappedTopics` may be absent.
- `404 IMPROVEMENT_PLAN_NOT_AVAILABLE` with `reason` (`QUALIFIED | NO_RESULT | NOT_PUBLISHED |
  NOT_LEVEL_1`), read from `error.reason` or `error.details.reason`. `QUALIFIED` shows "You're on
  to Level 2" with a link to `/app/student/level-2`; the others show "Your plan will appear after
  results are published" (unknown reason: same calm message).
- `POST /refresh`: `{ data: PlanView & { refreshed?: boolean } }`. `refreshed: false` (or the
  server's no-op) shows "Nothing new yet". **Assumed:** the flag sits next to the plan fields.
- `POST /materials/:id/activity` body `{ activityType, progressPercentage? }` (no plan id; the
  server picks the plan). Answer: the material's `progress`, bare or as `{ progress }`.
  `422 ACTIVITY_NOT_ELIGIBLE` is shown as "spend a little more time, then try again".
- `POST /practice-tests/:id/start`: `{ attemptId, practiceTestId, questionCount, durationMinutes,
  resumed, startedAt }`. The page then opens `/app/practice/:attemptId` (the existing practice
  instructions/runner, which loads the attempt by id). `409 PRACTICE_TEST_NOT_AVAILABLE |
  PLAN_NOT_ACTIVE` and `429 DAILY_PRACTICE_LIMIT_REACHED` show kind messages.
- `/progress`: `practice`, `materials`, `overall` are read; `topics[]` is ignored (the plan's own
  `priorityTopics` are used). `/progress/history`: `[{ date, topic, topicId, score, practiceTestId }]`.

## UI rules

- Route `/app/student/improvement-plan` (`?planId=` for an earlier plan, read-only: refresh,
  practice and Mark as done are off unless the plan is `ACTIVE`). Nav "My improvement plan".
- "Mark as done" is enabled only after the server has seen the material opened (`viewed` or
  `STARTED`). A video sends `progressPercentage: 100` with COMPLETED (the student confirms).
- Opening a material goes to the existing study material page with location state
  `{ improvementPlanId }`; that page posts `OPENED` once after loading.
- Encouraging copy bands of overall progress: 0, under 40, under 80, 80 and up
  (`progress-model.ts`). All copy is in `features/improvement-plan/content/` and a test rejects
  "failed", "poor" and "weak".
- The student dashboard shows a link card only when the active plan exists.
- Not built: the `improvement-plan.config` control on the Settings page (the setting is a JSON
  object; the Settings catalog only has NUMBER, BOOLEAN, ENUM, TEXT and DATE controls).
