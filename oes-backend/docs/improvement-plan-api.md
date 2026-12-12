# Personalised improvement plan after Level 1 (Student)

Shared contract for backend AND frontend. Repo conventions apply (not the ticket's `success` wrapper):
envelopes `{ data, meta? }` / `{ error }`, camelCase, UUID ids, UTC `Z`, session cookie, role `STUDENT`,
permission `improvement-plan:view` (new, STUDENT). The student is always the session: no student id is ever
sent, and a plan, material or practice test of another student is **404 `IMPROVEMENT_PLAN_NOT_FOUND`**.
Extends [exam-evaluation-api.md](exam-evaluation-api.md), [level-eligibility-api.md](level-eligibility-api.md),
[practice-tests-api.md](practice-tests-api.md) and [study-materials-api.md](study-materials-api.md).
Tone rule for ALL student-facing text (API messages, notification, UI): supportive and improvement-focused;
never "failed", "poor", "weak" (use "topics to strengthen", "keep going").

## Decisions (confirm with the business)

1. **Eligibility.** A plan exists only for a source attempt whose exam level has `sequence = 1`, whose
   `results` row is `PUBLISHED`, whose active COMPLETED evaluation has `qualification_status =
   'NOT_QUALIFIED'` (the stored qualification, never a recomputed threshold), outcome is not `DISQUALIFIED`,
   the account is active, and section data exists (`exam_evaluation_sections` / `result_section_scores`
   rows). Qualified students get no plan (`GET /improvement-plan` = 404 `IMPROVEMENT_PLAN_NOT_AVAILABLE`
   with `reason: "QUALIFIED"`, which the UI answers by pointing to Level 2). "Eligible for another Level 1
   attempt" is **informational**, not a blocker: `reattempt` in the response says whether a published Level 1
   exam of the student's category that they may still register for exists (reuse the exam-eligibility /
   level-eligibility reads; do not block generation when none is scheduled yet).
2. **Trigger and idempotency.** Generation is internal: after results are published (the same place and
   pattern `level-eligibility` uses; after commit, outside the publish transaction, batches of 200, failures
   logged and retried), `generateImprovementPlan(attemptId)` runs for every newly PUBLISHED NOT_QUALIFIED
   Level 1 result. A 5-minute sweep job (`improvement-plan-sweep`) catches misses (published results without a
   plan) and also re-runs notifications. A re-evaluation that changes qualification: newly QUALIFIED = active
   plan of that source attempt becomes `CANCELLED` (history kept); newly NOT_QUALIFIED = generate.
   Idempotency: unique `(student_id, source_attempt_id)`; `insert ... on conflict do nothing`; a repeat
   returns the stored plan. Student endpoint `POST /generate` `{ attemptId }` only (re)reads the plan for the
   caller's own attempt (creates it when missing and eligible); it never changes an existing plan. Called with
   a qualified or foreign attempt = 404/409 as above.
3. **Versions.** `plan_version` = 1 + count of the student's earlier plans for that level. A new NOT_QUALIFIED
   Level 1 result creates a new plan (next version) and marks the previous `ACTIVE` plan `SUPERSEDED`
   (never deleted). Statuses: `ACTIVE | COMPLETED | SUPERSEDED | CANCELLED`. A plan becomes `COMPLETED` when
   overall progress is 100 %. Refresh (decision 9) keeps one plan row and appends a snapshot row to
   `student_improvement_plan_snapshots` (plan_id, revision, created_at, payload jsonb with topics and
   recommendations at that time). `GET /plans` lists all of the student's plans (history); every read endpoint
   accepts optional `?planId=` (own plans only), default = the ACTIVE plan, else the newest.
4. **Weak topic analysis.** Source = the attempt's section scores (`result_section_scores`, `exam_evaluation_sections`)
   and, where questions carry a topic, per-topic aggregates from the attempt's answered questions
   (`exam_attempt_questions` + `attempt_answers` joined to `questions.topic`; per topic: correct, incorrect,
   unanswered, marks). Percentage = marks obtained / total marks x 100 (negative marking per the stored
   evaluation; clamp 0..100); 2 decimals. Time spent is not used. Classification with the configured
   thresholds: `>= weak` STRONG; `critical <= p < weak` NEEDS_IMPROVEMENT; `< critical` PRIORITY.
   Priority bucket for the API: `HIGH` (PRIORITY), `MEDIUM` (NEEDS_IMPROVEMENT), `LOW` is never stored
   (STRONG sections are shown in `strengths`, not as plan topics). Plan topics = every section and, inside
   it, every topic that is not STRONG; a section without topic mapping is a plan topic by itself
   (`topicId: null`, `sectionId` set). Thresholds: system setting `improvement-plan.config` (JSON,
   `KNOWN_SETTINGS`, editable on the Settings page like others) `{ weakThresholdPercentage: 60,
   criticalThresholdPercentage: 40, targetScorePercentage: 70, refreshAfterPracticeTests: 2,
   minimumPracticeQuestions: 5, byLevel: { "<examLevelId>": { ...same keys, all optional } } }`; validate
   `0 < critical < weak <= 100`, `target >= weak`. The thresholds and target are **copied into the plan at
   generation** (`config_snapshot jsonb`), so later changes never alter an existing plan.
5. **Mapping to the library.** Sections and topics of results are matched to `study_material_sections` /
   `study_material_topics` by case-insensitive trimmed **name** (results only store names). Unmatched names
   still appear as plan topics (with `topicId`/`sectionId` null and no material ids), and are listed in
   `unmappedTopics` in the generate result and logged, so admins can add taxonomy rows. Never fabricate
   matches.
6. **Recommended materials.** At generation and refresh, for each plan topic find materials that are
   PUBLISHED, in the student's organization, whose topic (or, when the topic is null, section) matches, and that
   pass the **same visibility rules as the study-material library** (reuse the study-materials module's exported
   evaluation, add an export to its `index.ts` if needed; never duplicate the rules), match the student's
   level/category (null on the material = any), and are not archived. Rank: topic priority (HIGH first), then
   lowest previous score, then difficulty progression (EASY before MEDIUM before HARD, and a harder one only
   after the easier ones of that topic are completed), then newest. Up to `maxMaterialsPerTopic` (3, setting
   key in `improvement-plan.config`). Store in `improvement_plan_materials` (plan_id, material_id, topic row,
   recommendation_priority int (1 = first), recommendation_reason text (plain tone, e.g. "Builds the basics
   of Problem Solving"), status `RECOMMENDED|STARTED|COMPLETED|REPLACED`). The rule engine sits behind an
   interface `RecommendationStrategy` so a smarter one can replace it without changing the endpoints.
   Listing re-checks visibility at read time (a material archived or hidden since is omitted and flagged).
7. **Practice tests.** There is no practice-test entity today (practice is per category). A plan **practice
   test** is a plan-scoped row `improvement_plan_practice_tests` (id = the `practiceTestId` of the API; plan_id,
   topic row, difficulty, question_count, duration_minutes, recommendation_priority, status
   `RECOMMENDED|IN_PROGRESS|COMPLETED`, created_at, completed_at). Per plan topic one `EASY` test, plus a
   `MEDIUM` one for HIGH priority topics; `question_count` = min(10, available pool) and a topic with fewer than
   `minimumPracticeQuestions` available questions falls back to the whole section, else the whole category
   (title says so). The pool = the existing practice rules (active, APPROVED, supported types, the category)
   filtered by `questions.topic` (case-insensitive) or the section, and by complexity for difficulty where
   `questions` has it. **Reuse the practice engine**: starting calls the practice-tests module (export a function from its
   `index.ts`; add nullable `practice_attempts.improvement_test_id` and a filter parameter) and the rest of the
   test (questions, answers, submit, result) goes through the existing `/api/v1/practice/attempts/*` routes
   and server-side scoring; correct answers stay hidden until `/review` after completion. The daily practice
   limit still applies (429 `DAILY_PRACTICE_LIMIT_REACHED`). Titles are generated ("Problem Solving practice:
   basics").
8. **Practice progress is computed from evaluated attempts.** `student_practice_progress` (student_id,
   practice_test_id, attempt_id unique, plan_id, topic row, score, percentage, completed_at) is upserted from
   `practice_attempts` that are completed and evaluated and carry `improvement_test_id` (done lazily on every
   read of progress/plan and by the sweep job). Page visits never count. `bestScore`, `latestScore`,
   `averageScore` are percentages over completed tests; `improvement` = latest percentage of the first
   recorded practice vs the latest (points; null with fewer than 2 tests).
9. **Progress formulas** (all 0..100, integers, server computed):
   - material progress = completed recommended materials / recommended materials;
   - practice progress = distinct completed plan practice tests / plan practice tests;
   - topic progress = clamp((best current practice % of that topic - previous %) / (target - previous)) x 100
     blended 70/30 with the topic's completed-materials share; if the topic has no tests, only materials; if
     neither exist, 0; topic improvement % = mean of topic progress;
   - overall = mean of material progress, practice progress and topic improvement.
   Material state: `NOT_STARTED | STARTED | COMPLETED` (from activity). Encouraging copy is chosen by the
   frontend from bands of overall progress (0, <40, <80, >=80).
10. **Material activity** (`POST /materials/:materialId/activity` `{ activityType: 'OPENED'|'STARTED'|'PROGRESS'|'COMPLETED', progressPercentage? }`;
    `student_material_activity`: student_id, material_id, plan_id, activity_type = highest state reached,
    progress_percentage, opened_at, started_at, completed_at, updated_at; unique (student_id, material_id,
    plan_id)). Rules: the material must be in the student's plan (404 otherwise) and still visible; progress
    0..100 (400), never decreases; `OPENED` is always accepted; `COMPLETED` is accepted only when the server
    has seen an earlier OPENED/STARTED and the minimum engagement passed: ARTICLE/PDF/WORKSHEET at least
    `minimumReadSeconds` (default 20, setting) since `opened_at`; VIDEO with `progressPercentage >= 90`;
    VIDEO_LINK cannot be tracked beyond OPENED/COMPLETED by the student's own click after `minimumReadSeconds`.
    Otherwise 422 `ACTIVITY_NOT_ELIGIBLE`. A repeat COMPLETED is idempotent (200, nothing changes). Updates
    plan material status. Students cannot send scores, priorities or plan ids that are not theirs.
11. **Refresh** (`POST /refresh`, plus automatic after `refreshAfterPracticeTests` newly completed tests since the
    last refresh, evaluated lazily on read and by the sweep, never after every activity). In one transaction
    under a row lock on the plan: sync practice progress; recompute topic progress; **re-rank**: topics whose
    best current practice is >= target become `ACHIEVED` (kept, shown as done), others keep their original
    previous score and priority unless practice shows they are now above the weak threshold (then priority
    drops one bucket); completed recommendations are marked `COMPLETED` and, when a topic still needs work,
    replaced by the next material/difficulty (old row `REPLACED`, history kept); write a snapshot (decision 3);
    set `last_refreshed_at`; audit `improvement-plan.plan.refreshed`. Response = the plan view. A refresh
    with nothing new is a no-op (200, `refreshed: false`).
12. **Next attempt.** The ACTIVE plan stays visible until the next Level 1 attempt of that exam is
    published. Then: qualified -> plan `COMPLETED`/`SUPERSEDED` with note, student sees the Level 2 flow
    (level-eligibility); not qualified -> a new plan (decision 3).
13. **Notifications.** After the plan row commits, `improvement_plans.notified_at` is null; the sweep job (and an
    immediate best-effort call) sends one in-app notification through the existing `NotificationPublisher`
    (new category `IMPROVEMENT_PLAN` added by migration to the notifications category check, or reuse
    `STUDY_MATERIAL` if adding it is not possible) with the encouraging text "Your improvement plan is ready!
    We've identified a few topics where focused practice can help you improve. Start with your recommended
    materials and keep building your confidence.", link to `/app/student/improvement-plan`, idempotency key
    `IMPROVEMENT_PLAN_READY:{planId}`; retried until `notified_at` is set. Optional milestone notification
    (overall progress crosses 50 % and 100 %, key `IMPROVEMENT_PLAN_MILESTONE:{planId}:{50|100}`). Email/SMS are
    not sent in this ticket.
14. **Audit** (`audit.record`): `improvement-plan.plan.generated|refreshed|superseded|cancelled|completed`,
    metadata with counts (never scores of other students). Student reads are not audited.
15. **Not in this ticket:** re-attempt registration itself and reminder campaigns (other stories), admin
    screens for the plan, ML recommendations.

## Endpoints (student; prefix `/api/v1/student`)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/improvement-plan` | plan view (below); `?planId=` |
| GET | `/improvement-plan/plans` | history: `[{ planId, version, status, sourceAttemptId, sourceExam {id,title}, generatedAt, overallScore, overallProgress }]` |
| POST | `/improvement-plan/generate` | `{ attemptId }` -> `{ planId, status, created, priorityTopics[], unmappedTopics[] }` (201 created, 200 existing) |
| GET | `/improvement-plan/topics` | `TopicView[]` |
| GET | `/improvement-plan/materials` | paged; `?topicId&difficulty&page&pageSize|limit&planId` ; `MaterialRecommendation[]` |
| POST | `/improvement-plan/materials/:materialId/activity` | decision 10; returns the material's `progress` |
| GET | `/improvement-plan/practice-tests` | `PracticeRecommendation[]` |
| POST | `/practice-tests/:practiceTestId/start` | decision 7; `{ attemptId, practiceTestId, questionCount, durationMinutes, resumed, startedAt }`; 404 not own/unknown, 409 `PRACTICE_TEST_NOT_AVAILABLE` (plan not ACTIVE or pool too small), 429 daily limit |
| GET | `/improvement-plan/progress` | `{ practice { testsCompleted, latestScore, bestScore, averageScore, improvement }, materials { viewed, completed, totalRecommended }, topics[], overall { materials, practice, topicImprovement, overall } }` |
| GET | `/improvement-plan/progress/history` | `[{ date, topic, topicId, score, practiceTestId }]` ascending by date; `?topicId&planId` |
| POST | `/improvement-plan/refresh` | decision 11 |

`PlanView`: `planId, version, status, generatedAt, lastRefreshedAt, sourceExam {id,title}, sourceAttemptId,
overallScore (Level 1 %), targetScore, headline (encouraging sentence from the server's catalogue),
strengths [{ sectionName, scorePercentage }], priorityTopics [TopicView], recommendedMaterials
[MaterialRecommendation (max 6 here)], practiceTests [PracticeRecommendation (max 6)], progress { materialsViewed,
materialsTotal, testsCompleted, testsTotal, overall }, reattempt { possible, nextExamId|null, nextExamStartsAt|null },
unmappedTopics`.
`TopicView`: `topicId|null, sectionId|null, topicName, sectionName, previousScore, priority ('HIGH'|'MEDIUM'), targetScore,
currentScore|null, progressPercentage, status ('IN_PROGRESS'|'ACHIEVED'), materialsCount, practiceTestsCount`.
`MaterialRecommendation`: `materialId, title, type, topic, difficulty, priority ('HIGH'|'MEDIUM'), reason, downloadAllowed,
progress { state, viewed, completed, progressPercentage }` (never a storage key or URL; opening goes through the
existing study-material endpoints).
`PracticeRecommendation`: `practiceTestId, title, topic, difficulty, questionCount, durationMinutes, bestScore|null, attempts,
recommended: true, status`.

Errors: 401/403 standard; 404 `IMPROVEMENT_PLAN_NOT_FOUND`, 404 `IMPROVEMENT_PLAN_NOT_AVAILABLE` (`reason`:
`QUALIFIED | NO_RESULT | NOT_PUBLISHED | NOT_LEVEL_1`); 409 `PRACTICE_TEST_NOT_AVAILABLE | PLAN_NOT_ACTIVE`; 422
`ACTIVITY_NOT_ELIGIBLE`; 400 validation; 429 `DAILY_PRACTICE_LIMIT_REACHED`.

## As built (differences from the text above)

- `IMPROVEMENT_PLAN_NOT_AVAILABLE` carries the reason as `details: [{ field: 'reason', issue: 'QUALIFIED' | 'NO_RESULT' | 'NOT_PUBLISHED' | 'NOT_LEVEL_1' }]`.
- Plan view has an extra nullable `note`. `POST /refresh` returns the plan view plus `refreshed: boolean`. `unmappedTopics` is `string[]`.
- Activity returns `{ materialId, progress: { state, viewed, completed, progressPercentage } }`.
- Paged lists use the standard `meta` (`page`, `pageSize`, `totalItems`, `totalPages`); `limit` is an alias of `pageSize`.
- Practice start returns 201 for a new attempt and 200 when resumed; the runner continues on the existing `/api/v1/attempts/*` routes. Start and refresh take no body.
- Overall progress is the mean of the components that have something to measure (a plan without published materials can still reach 100). A plan always has at least one topic (the lowest section when nothing is below the weak threshold). Topic scores come from the stored evaluation (`exam_evaluation_questions` joined to `questions.topic`).
- `improvement-plan.config` is a JSON setting (also holds `maxMaterialsPerTopic` and `minimumReadSeconds`); it is editable through the system-settings API, not the Settings page.
- CANCELLED plans (re-evaluation made the attempt QUALIFIED) are restored to ACTIVE if it becomes NOT_QUALIFIED again; SUPERSEDED when the student fails again or qualifies later.
