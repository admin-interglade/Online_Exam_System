# Proctoring violation rules and integrity score

Configurable rules that evaluate an attempt's proctoring events, keep an **integrity score**, and act when a
threshold is reached: warn, give a final warning, flag for review, pause, or submit automatically. Builds on the
event log (docs/proctoring-events-api.md) and the forced submission flow (docs/exam-submission-api.md).

## Rules

Stored on the exam template version (`exam_template_versions.violation_rules jsonb`, migration
`202612210001_violation_rules`), edited with the rest of the DRAFT configuration (`violationRules` in the POST/PUT
body of docs/exam-templates-api.md), copied to a new version, and locked once the version is published.

```json
{
  "enabled": true,
  "events": [
    { "eventType": "TAB_SWITCH", "weight": 10, "countsAsViolation": true },
    { "eventType": "WINDOW_BLUR", "weight": 0, "countsAsViolation": false }
  ],
  "thresholds": [
    { "id": "tab-final", "metric": "EVENT_COUNT", "eventType": "TAB_SWITCH", "value": 3, "action": "FINAL_WARNING" },
    { "id": "tab-submit", "metric": "EVENT_COUNT", "eventType": "TAB_SWITCH", "value": 5, "action": "AUTO_SUBMIT" },
    { "id": "low-score", "metric": "SCORE_AT_OR_BELOW", "value": 50, "action": "FLAG_FOR_REVIEW",
      "message": "Your attempt will be reviewed." }
  ]
}
```

- `events`: any of the runner's event types (browser events and webcam/audio detections), each at most once.
  `weight` 0–100 (2 decimals) is taken off the score per event; `countsAsViolation` puts it in the violation count.
  Types not listed weigh 0 and are not violations.
- `thresholds` (at most 20), each with a stable `id` (`^[a-z0-9][a-z0-9-]{0,39}$`):
  - `EVENT_COUNT`: stored events of `eventType` (which must be listed in `events`) reach `value` (1–200);
  - `VIOLATION_COUNT`: violations reach `value` (1–200);
  - `SCORE_AT_OR_BELOW`: the score falls to `value` (0–99.99) or lower.
- `action`: `WARN` < `FINAL_WARNING` < `FLAG_FOR_REVIEW` < `PAUSE` < `AUTO_SUBMIT`. Within one lane (one event type,
  all violations, or the score) a threshold reached later may not be milder than an earlier one (422, e.g. "A later
  threshold cannot be milder than an earlier one (3: Final warning, 5: Warning).").
- `message` (≤ 200): what the student is told; the default wording for the action otherwise.
- `enabled: false`: events still lower the score; no threshold acts.

**Who may change them.** Only a **Portal Admin** may set or change `violationRules` (403 `FORBIDDEN` with
`field: violationRules` for anyone else; an Organization Admin may still save the template with the rules
unchanged). `violationRules` and `proctoringPolicy` are never sent together (422); setting rules clears the simple
policy. Students have no way to read or change rules or scores.

**Simple policy.** A template without rules keeps the simple policy (`proctoringPolicy`, org setting, default). The
engine evaluates it as equivalent rules: every violation type weighs `100 / maxViolations`, threshold `flag-after`
(`VIOLATION_COUNT ≥ flagAfter` → FLAG_FOR_REVIEW) and `violation-limit` (`≥ maxViolations` → WARN, FLAG_FOR_REVIEW
or AUTO_SUBMIT for FORCE_SUBMIT). Behaviour of existing exams is unchanged.

**Versioning.** The attempt captures the rules at start (`exam_attempts.violation_rules`, beside
`proctoring_policy`): later edits or versions never change a running attempt.

## Evaluation

Inside the transaction that stores events (single event, batch, snapshot detections), under the attempt's row lock:

1. The state is read from the database: per-type counts, the violation count, `exam_attempts.integrity_score`
   (starts at 100) and the thresholds already evaluated.
2. Each stored event takes its weight off the score (never below 0) and is stored with `weight` and `score_after`.
   Severity: CRITICAL for a face mismatch, for an event that fires a flag or harsher, or for a violation once the
   attempt is flagged; INFO for an unweighted non-violation; else WARNING (the simple policy keeps its own severity
   rules).
3. Each threshold fires **at most once per attempt**, at the event that reaches it: one row in
   `proctoring_rule_evaluations` (unique `(attempt_id, threshold_id)`, append-only like the event log) with the
   observed value, score, triggering event and outcome:
   - `FLAG_FOR_REVIEW`, `PAUSE`, `AUTO_SUBMIT` put the attempt in the review queue
     (`proctoring_review_status = FLAGGED`, `flagged_at`);
   - `PAUSE` sets `paused_at`/`pause_reason` (SKIPPED `ALREADY_PAUSED` when already paused);
   - `AUTO_SUBMIT` finalizes the attempt once (`PROCTOR_FORCED`, actor SYSTEM, reason code
     `PROCTORING_VIOLATION_THRESHOLD`); a second one in the same batch is SKIPPED `ALREADY_SUBMITTED`;
   - `WARN`, `FINAL_WARNING` (and every applied action) are returned to the student as `actions`.
   - Events that arrive after the attempt ended (offline replay) are scored and may still flag it; every other
     action is SKIPPED `ATTEMPT_ENDED`.
4. Replays and duplicates: an event id already stored is never evaluated again (docs/proctoring-events-api.md), and
   the lock plus the unique key make concurrent batches evaluate one after the other, so no action runs twice.

Audit: `exam-attempts.proctoring-rule-triggered` per evaluation (threshold, observed, action, APPLIED/SKIPPED,
score), `exam-attempts.integrity-score-changed` per batch that changed the score, the submission audit for an
automatic submission, `exam-attempts.proctoring-pause.resumed`, `proctoring.integrity.viewed`.

Retention: evaluations follow `proctoring.retention` (eventDays) and are purged with the events.

## Student responses

`POST /student/exam-attempts/:attemptId/proctor-events` and `/proctor-events/batch` add:

```json
{ "actions": [ { "action": "FINAL_WARNING", "message": "Final warning: …" } ], "paused": false }
```

The snapshot upload answer has the same two optional fields. The violation standing (`maxViolations`, `flagAfter`,
`action`) describes template rules in the simple policy's terms: `maxViolations` is the lowest AUTO_SUBMIT
violation-count threshold (else the highest violation-count threshold, 0 = none), `flagAfter` the lowest
FLAG_FOR_REVIEW one (0 = none). The score is never shown to students.

**Pause.** While paused: the questions and status payloads carry `paused: { since, reason }`; the time left is
frozen (the deadline moves with the clock); answers, navigation and submit answer **409 `ATTEMPT_PAUSED`** (the
page keeps answers and retries); the expiry worker skips the attempt; reopening the page (resume) still works.

## Reviewer endpoints

All under `/api/v1/proctor/exam-attempts`, scoped to the reviewer's organization (and school for a School Admin);
another organization's attempt is 404.

| Method | Path | Access | |
| --- | --- | --- | --- |
| GET | `/?status=FLAGGED\|PAUSED\|ALL&page&pageSize` | `proctoring:read` | Flagged or paused attempts, paused first |
| GET | `/:attemptId/integrity` | `proctoring:read` | Score, rules source and rules, event counts with weights, every evaluation (audited) |
| POST | `/:attemptId/resume-paused` `{ "reason": "…" }` | `attempts:force-submit` (Org/Portal Admin) | Ends the pause; the deadline moves by the time paused. 409 `ATTEMPT_NOT_PAUSED` otherwise |

A proctor's forced submit with reason `PROCTORING_VIOLATION_THRESHOLD` is accepted once the violation limit is
reached or a rule has flagged the attempt.
