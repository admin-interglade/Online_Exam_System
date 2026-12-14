# Leaderboard: published rankings for students, rules, calculation and publication for admins

Shared contract for backend AND frontend. Module `src/modules/leaderboard`, migration
`202612200001_leaderboard`. Envelopes `{ data }` / `{ error }`, session cookie, UTC `Z` timestamps. Every
response is `Cache-Control: private, no-store`.

## Routes (under `/api/v1`)

| Method | Path                                      | Access                                                         | Purpose                                         |
| ------ | ----------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------- |
| GET    | `/student/leaderboard`                    | STUDENT + `results:read`, rate limited per account             | One page of a published leaderboard + own rank  |
| GET    | `/student/leaderboard/options`            | same                                                           | Published leaderboards and their filter values  |
| GET    | `/admin/exams/:examId/leaderboard/rules`  | ORGANIZATION_ADMIN / PORTAL_ADMIN + `results:read`             | Tie-breaking rules of the exam's level          |
| PUT    | `/admin/exams/:examId/leaderboard/rules`  | same + `results:publish`                                       | Save the rules as a new version                 |
| POST   | `/admin/exams/:examId/leaderboard/calculate` | same + `results:publish`                                    | Calculate a new ranking version                 |
| GET    | `/admin/exams/:examId/leaderboard/status` | same + `results:read`                                          | Calculation and publication status              |
| POST   | `/admin/exams/:examId/leaderboard/publish` | same + `results:publish`                                      | Publish the reviewed version                    |

No new permission codes: the existing `results:read` / `results:publish` already separate looking from acting.
An exam of another organization is a 404. Every rule save, calculation (success and failure) and publication is
audited: `leaderboard.rules.updated`, `leaderboard.ranking.calculated`, `leaderboard.snapshot.published`.

## The model

- **A leaderboard is one organization's exam cycle and level** (e.g. `2026-27` + `LEVEL_1`). An exam belongs to
  one category, so a level-wide population is the only way to rank "all students of the level". The admin routes
  take any exam of the level and cycle; `status.exams` lists the exams that share the leaderboard.
- **Exam cycle** = the Indian academic year (April–March, `PUBLIC_SITE_TIME_ZONE`) of the exam's `starts_at`,
  the same interim rule as certificates (`examCycleOf`). An exam without a start date has no cycle:
  409 `LEADERBOARD_CYCLE_UNKNOWN`.
- **Population**: for each student, their latest published result among the group's exams, with
  `results.status = 'PUBLISHED'`, `outcome <> 'DISQUALIFIED'`, attempt finished and not disqualified.
  Provisional and withheld results never take part. School and category come from the active evaluation (as at
  the exam), falling back to the attempt/profile; **region** is that school's `state`.
- **Snapshots are immutable.** A calculation writes `leaderboard_snapshots` (with a copy of the rules and the
  rule version used) and `leaderboard_entries` (overall, school, category and region ranks, score, percentage,
  percentile, time taken, submission time). A trigger refuses updates to entries. Statuses:
  `CALCULATING → COMPLETED | FAILED`, `COMPLETED → PUBLISHED → SUPERSEDED`. At most one `CALCULATING` and one
  `PUBLISHED` snapshot per group (partial unique indexes). A `CALCULATING` row older than 15 minutes (crashed
  process) is marked `FAILED` (`CALCULATION_ABANDONED`) by the next calculation.
- **Students only ever read the `PUBLISHED` snapshot.** A new calculation is invisible until it is published.

## Ranking rules

```json
{ "rules": [
    { "field": "TOTAL_SCORE", "direction": "DESC", "priority": 1 },
    { "field": "SECTION_SCORE", "direction": "DESC", "priority": 2, "sectionPosition": 1 },
    { "field": "TIME_TAKEN", "direction": "ASC", "priority": 3 }
  ],
  "ruleVersion": 0 }
```

- Fields: `TOTAL_SCORE` (marks obtained), `PERCENTAGE`, `SECTION_SCORE` (needs `sectionPosition`, 1 = first
  section), `TIME_TAKEN` (submitted − started), `SUBMISSION_TIME`. Directions `ASC` / `DESC`.
- Valid: 1–8 rules, unique priorities, each field once (a section once), and at least one of `TOTAL_SCORE` /
  `PERCENTAGE`. Problems are 400 `VALIDATION_FAILED` with `details[].field = body.rules.<i>.<field>`.
- Rules belong to the **level** (all its exams share them) and are versioned: `ruleVersion` in the body is the
  version being edited (0 = defaults); a stale one is 409 `LEADERBOARD_RULES_CONFLICT`. Saving identical rules
  creates no version. Defaults while none is saved: `TOTAL_SCORE DESC`, `TIME_TAKEN ASC`, `SUBMISSION_TIME ASC`.
- A missing value (e.g. no section score) sorts last whatever the direction. **The final tie-breaker is always
  the student id**, so ranks are unique (1, 2, 3 …) and the same data and rules always give the same ranks.
- Percentile = 100 × (students scoring ≤ this score) / population, 2 decimals (as exam rankings).

## Admin

`POST …/calculate` (no body) answers when done:
`{ examId, examCycle, level, rankingVersion, processedStudents, status: "COMPLETED" }`. 409
`LEADERBOARD_NO_RESULTS` (nothing published to rank), `LEADERBOARD_CALCULATION_IN_PROGRESS`,
`LEADERBOARD_CYCLE_UNKNOWN`. Each call is a new version; a failure leaves a `FAILED` snapshot with
`error.code = CALCULATION_FAILED`.

`GET …/status`:
`{ examId, examCycle, level, levelName, exams: [{ examId, title }], eligibleResults, latest, published,
canCalculate, canPublish, resultsChangedSinceCalculation, blockers: string[] }`; `latest` / `published` are
`{ rankingVersion, status, processedStudents, ruleVersion, startedAt, completedAt, publishedAt, error }` or null.

`POST …/publish` `{ "rankingVersion": 3, "confirm": true }` publishes only the **latest** version, only when it
is `COMPLETED` and no published result changed after it was calculated (`results.updated_at`; e.g. a
re-evaluation). Otherwise 409 `LEADERBOARD_VERSION_CONFLICT`. The previous publication becomes `SUPERSEDED`.
Publishing the already published version changes nothing. Answers with the new status.

## Student

`GET /student/leaderboard?examCycleId=2026-27&level=LEVEL_1&scope=OVERALL&page=1&pageSize=20`

- All parameters optional. Without `examCycleId`/`level`: the latest published leaderboard the student is ranked
  in, else the latest published one. Nothing published: 409 `LEADERBOARD_NOT_PUBLISHED`
  ("Leaderboard is not available yet.").
- `scope`: `OVERALL` and `LEVEL` (both the whole cycle-and-level population), `SCHOOL`, `CATEGORY`, `REGION`.
  The grouped scopes rank within `schoolId` / `categoryId` / `regionId` (the state name); when it is not given
  the student's own group is used, and a student who is not ranked must give it (400
  `LEADERBOARD_FILTER_INVALID`).
- `categoryId` / `schoolId` / `regionId` also narrow the other scopes (the rank shown stays the scope's rank). A
  value with no ranked student in the snapshot is 400 `LEADERBOARD_FILTER_INVALID`
  (`details[].field = query.<name>`); a valid combination with no match is an empty page.
- `page` from 1, `pageSize` 1–100 (default 20); `limit` is an alias of `pageSize`.

```json
{ "data": {
  "filters": { "examCycleId": "2026-27", "level": "LEVEL_1", "levelName": "Level 1", "scope": "OVERALL",
               "categoryId": null, "schoolId": null, "regionId": null },
  "ranking": [ { "rank": 1, "studentName": "Te*** Pa***", "schoolName": "School A", "score": 342,
                 "percentage": 97.71, "isCurrentStudent": false } ],
  "pagination": { "page": 1, "pageSize": 20, "totalItems": 2500, "totalPages": 125 },
  "studentPosition": { "rank": 1842, "score": 201, "percentage": 57.43, "percentile": 26.4,
                       "totalRanked": 2500, "isInsideCurrentPage": false },
  "rankingVersion": 3, "publishedAt": "2026-12-01T10:00:00.000Z",
  "privacy": { "displayNameMode": "MASKED", "showSchool": true } } }
```

- `studentPosition` is the caller's own entry (from the session, never a parameter), in the scope's rank; null
  when they are not part of this ranking. No other student id, email, phone or address is ever returned.
- **Privacy** (tenant setting `leaderboard.privacy`, `{ displayNameMode: "FULL" | "MASKED", showSchool }`,
  default `MASKED` + `true`): masking is server-side, `Tejas Patil` → `Te*** Pa***` (one- or two-letter words
  keep one letter). With `showSchool: false` the school is `null`, the school filter is not offered and
  `scope=SCHOOL` / `schoolId` is 400.

`GET /student/leaderboard/options?examCycleId&level` (never an error):
`{ leaderboards: [{ examCycleId, level, levelName, publishedAt }], selected: { examCycleId, level } | null,
categories: [{ id, name }], schools: [{ id, name }], regions: [{ id, name }], scopes: [...] }`; the filter values
are those with ranked students in the selected leaderboard.

## Performance

- No ranking happens on a student request: pages read `leaderboard_entries` by the scope's pre-calculated rank
  with indexes `(snapshot_id, overall_rank)` (unique), `(snapshot_id, student_id)` (unique),
  `(snapshot_id, school_id, school_rank)`, `(snapshot_id, category_id, category_rank)`,
  `(snapshot_id, region, region_rank)`. The student's own rank is one indexed lookup.
- Pages are cached (docs/caching.md): `leaderboard:snapshot:{snapshotId}:page:{filterHash}`, the hash covering
  scope, filters, page, page size and the privacy setting, TTL `CACHE_TTL_LEADERBOARD_SECONDS`. A snapshot never
  changes, so a recalculation/publication is a new key; publication also deletes the superseded snapshot's keys.
  Cached values hold display names (already masked) and student ids (to flag the caller's row), never contact
  data.
- Rate limit per account (students of one school share an address): `LEADERBOARD_RATE_LIMIT_MAX` (120) per
  `LEADERBOARD_RATE_LIMIT_WINDOW_MS` (60 000).
- Calculation runs inside the request, in memory over one query, entries inserted in batches of 1 000. Measure it
  on production-sized data; move it to a background job if it gets too slow for a request.

## To confirm

1. Exam cycle rule (academic year of the exam start) until an exam-cycle record exists.
2. Population when a student has results in several exams of one level and cycle: the latest is used.
3. Rules are per level (shared by every exam of the level), not per exam.
4. Ranks are unique (the student id breaks a full tie); confirm whether tied students should share a rank.
5. Default privacy: masked names, school shown.
