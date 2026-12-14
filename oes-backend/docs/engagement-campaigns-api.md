# Engagement campaigns and reminders for non-qualified students

Shared contract for backend AND frontend. Repo conventions apply (not the ticket's bare payloads):
envelopes `{ data, meta? }` / `{ error:{code,message,details[]} }`, camelCase, UUID ids, UTC `Z` instants
(calendar dates `YYYY-MM-DD` in the organization time zone, `PUBLIC_SITE_TIME_ZONE`), session cookie auth,
pagination `?page&pageSize`, URLs under `/api/v1`. Validation errors are 400. Builds on:
[message-queue.md](message-queue.md), [messaging-api.md](messaging-api.md),
[email-notifications-api.md](email-notifications-api.md), [broadcasts-api.md](broadcasts-api.md),
[improvement-plan-api.md](improvement-plan-api.md), [reattempt-api.md](reattempt-api.md),
[study-materials-api.md](study-materials-api.md), [rbac.md](rbac.md).

## Reuse, do not rebuild

The delivery plumbing exists. This module adds targeting, scheduling, cooldown, tracking and analytics.

- **Email**: `EmailNotificationQueue.enqueue` (email-notifications). **SMS**: `MessageNotificationQueue.enqueue`
  (message-notifications). **In-app**: `NotificationPublisher` (student-notifications, table `notifications`).
  These already do async delivery, retry with backoff, dead letters, idempotency keys, masking, provider webhooks
  and the delivery status. DO NOT write new email/SMS workers or webhooks. Read their `index.ts` exports and rules.
- Import other modules only through their `index.ts` (add exports there when needed). Tables are declared with
  `declare module '../../database/schema.js'`. Follow the AppModule pattern (controller, service, repository,
  rules, schemas, tables, index) and register in `src/modules/index.ts`. Jobs go in `AppModule.jobs`
  (PollingWorker, see `broadcasts/exam-reminders.ts` as the closest precedent for a scheduled sweep).
- Email/SMS content comes from templates keyed by an **event type**. Register new event types
  `ENGAGEMENT_NEW_MATERIAL`, `ENGAGEMENT_PRACTICE_REMINDER`, `ENGAGEMENT_NO_ACTIVITY`,
  `ENGAGEMENT_REATTEMPT_UPCOMING`, `ENGAGEMENT_REATTEMPT_REGISTRATION_OPEN` in the email catalog
  (`email-templates.catalog.ts`) and the SMS catalog (`sms-templates`), with default templates and placeholders
  (`studentName`, `examName`, `examDate`, `materialTitle`, `daysToExam`, `actionUrl`). They are promotional
  (optional), never mandatory, no email fallback for SMS. The campaign's `templateId` of the ticket is therefore
  `templateEvent` (one of these codes); admins edit wording in the existing Email/SMS template screens. The
  in-app text is stored on the campaign (`inApp: { title, message }`, plain text, max 120/500, validated).
  Templates are already sanitized/validated by those modules; campaign text is validated here (no HTML, no URLs
  other than in-app paths).

## Decisions (confirm with the business)

1. **Permissions** (new, in migration + `permission-matrix.ts` + `docs/rbac.md`): `engagement-campaigns:read`
   (ORGANIZATION_ADMIN, PORTAL_ADMIN), `engagement-campaigns:manage` (PORTAL_ADMIN and ORGANIZATION_ADMIN),
   `engagement-metrics:read` (ORGANIZATION_ADMIN, PORTAL_ADMIN), `engagement:use` (STUDENT: notifications,
   events, reminders, preferences). Organization from the session; another organization's record is 404;
   school-scoped sessions 403. A student endpoint always uses the signed-in user.
2. **Campaign** `engagement_campaigns`: id, organization_id, name (1..120), description (<=500), `target`
   `{ studentStatus: LEVEL_1_NOT_QUALIFIED | REATTEMPT_ELIGIBLE | NO_RECENT_ACTIVITY | UPCOMING_REATTEMPT,
   categoryIds?: uuid[], schoolIds?: uuid[] }`, `triggerType` (`NEW_MATERIAL | PRACTICE_REMINDER |
   UPCOMING_REATTEMPT | NO_ACTIVITY | REATTEMPT_REGISTRATION_OPEN`), `triggerConfig` per type
   (`NO_ACTIVITY`/`PRACTICE_REMINDER`: `inactiveDays` list e.g. `[7,14]` where the later step is the
   "stronger" reminder (step index sent as placeholder variant); `UPCOMING_REATTEMPT`: `daysBefore` list e.g.
   `[30,14,7,1]`, each 0..365, configurable not hardcoded; `NEW_MATERIAL`: `lookbackHours` default 24;
   `REATTEMPT_REGISTRATION_OPEN`: none), `channels` (`EMAIL|SMS|IN_APP`, at least one), `templateEvent`, `inApp`,
   `cadence { frequency: DAILY|WEEKLY|MONTHLY, maxMessagesPerPeriod 1..20 }`, `cooldownHours` (>=1, default 72;
   the minimum gap between two messages of the SAME campaign to one student), `maxMessagesPerStudentPerPeriod`
   (across all campaigns, per `cadence.frequency` window; default 4), `startDate`/`endDate` (calendar dates,
   `endDate >= startDate`), `status` (`DRAFT|ACTIVE|PAUSED|ENDED`), `version`, audit columns.
   Validation: trigger config shape matches the type, `templateEvent` matches the trigger type, in-app required
   when `IN_APP` selected. Edits to an ACTIVE campaign are allowed (audited, `version` increments; sends already
   queued are unaffected). A campaign past `endDate` becomes `ENDED` by the job.
3. **Eligibility (server-side, re-checked right before enqueue, in the same transaction as the notification
   row)**: student active; has a published Level 1 (sequence 1) result NOT_QUALIFIED and has not qualified
   since (use the same rule as improvement-plan's source query / `qualifiedLevelIds`); for
   `UPCOMING_REATTEMPT`/`REGISTRATION_OPEN`/`REATTEMPT_ELIGIBLE` the reattempt module says the student is
   eligible with a future cycle (use its exported eligibility service, never reimplement), and the student has
   not already registered (non-CANCELLED `exam_registrations` for that cycle); campaign ACTIVE and today within
   the dates in the organization time zone; channel preference on (decision 5); cooldown: no non-FAILED
   engagement notification for (student, campaign) within `cooldownHours`; period cap not exceeded; no
   duplicate (idempotency key below). A student who becomes qualified or re-registers drops out on the next
   evaluation and any still-QUEUED engagement notification for them is CANCELLED by the job before send
   (check `engagement_notifications.status='QUEUED'` rows each sweep against the same eligibility).
4. **Scheduler job** `engagement-campaign-sweep` (interval setting, default 15 min, jobs enabled flag like the
   others): for every ACTIVE campaign in window: create an `engagement_campaign_runs` row
   (`run_at`, `target_count`, `queued_count`, `skipped_count`, `failed_count`, `status`
   `RUNNING|COMPLETED|FAILED`, `error`), evaluate the audience in batches (cursor, bounded batch size, never
   load all students at once), and enqueue. Per trigger:
   - `NEW_MATERIAL`: study materials published (status PUBLISHED, `published_at`) since the campaign's last
     material cursor (`engagement_campaigns.last_material_cursor`), within lookback; audience = eligible
     students whose level/category/topics match the material's visibility (use the study-materials module's
     exported visibility/matching function; do not duplicate visibility rules; add an export if missing).
     Idempotency per (campaign, student, material). Studies show materials are never shown to a student who
     cannot see them: respect visibility.
   - `PRACTICE_REMINDER` / `NO_ACTIVITY`: last study activity = max of improvement-plan activity, study
     material access/download logs and practice attempts (existing tables; read them through each module's
     exported repository/query helper or a read-only SQL view added in the migration); a reminder step fires
     when inactive days >= `inactiveDays[i]` and the step was not sent yet since the last activity; the later
     step is sent as the "stronger" variant (`data.reminderStep`).
   - `UPCOMING_REATTEMPT`: for each eligible student's next eligible cycle, `daysBefore` counted on calendar
     days in the organization time zone to the exam date (or registration deadline, whichever
     `triggerConfig.anchor` = `EXAM_DATE|REGISTRATION_DEADLINE` says, default `REGISTRATION_DEADLINE`); each
     offset fires once per (student, cycle). A job that was down catches up only the latest missed offset.
   - `REATTEMPT_REGISTRATION_OPEN`: the first time a Level 1 cycle's registration is open to an eligible
     student, once per (student, cycle).
   Idempotency key: `engagement:{campaignId}:{studentId}:{channel}:{subjectKey}` where `subjectKey` is the
   material id, `cycle:{examId}:{offset}`, or `step:{i}:{lastActivityDay}`; a unique index on
   `engagement_notifications(idempotency_key)` makes a re-run harmless.
5. **Preferences**: `notification_preferences` (message-notifications) already holds `email`, `sms`,
   `whatsapp`, `promotional`. Add column `in_app_engagement boolean default true` (migration). Engagement is
   OPTIONAL: an engagement email/SMS is sent only when the channel flag is on (and `promotional` is not off for
   SMS if the existing SMS rules require it, follow `allowedByPreferences`); in-app only when
   `in_app_engagement`. Transactional/mandatory events (OTP, payment, security) are never touched by these
   preferences and must keep working; add a test. No row yet = defaults (all on).
6. **Notification records** `engagement_notifications`: id, organization_id, campaign_id, run_id, student_id,
   channel, template_event, `status` (`QUEUED|PROCESSING|SENT|DELIVERED|OPENED|CLICKED|FAILED|CANCELLED`),
   `reminder_key`/subject columns (`material_id`, `exam_id`), `idempotency_key` unique, `provider_ref_type`
   (`EMAIL|MESSAGE|IN_APP`) + `provider_ref_id` (the underlying email_notifications / message_notifications /
   notifications row), `provider_message_id`, `queued_at`, `sent_at`, `delivered_at`, `opened_at`,
   `clicked_at`, `failure_reason` (fixed wording/kind, never provider text), created_at/updated_at. The
   underlying queues still do the sending; a **status sync** step in the sweep (or its own job) copies the
   underlying status/timestamps into this row (status only moves forward: QUEUED<PROCESSING<SENT<DELIVERED<
   OPENED<CLICKED; FAILED/CANCELLED are terminal). Opens/clicks come from the email provider webhook
   events the email module already stores (`email_notification_events`), not from client calls. In-app:
   SENT at creation, OPENED when the student opens it. Retry/dead-letter stays in the underlying queue.
7. **Events** `engagement_events`: id, organization_id, student_id, campaign_id (nullable), notification_id
   (nullable), `event_type` (`NOTIFICATION_DISPLAYED|NOTIFICATION_OPENED|MATERIAL_VIEWED|MATERIAL_DOWNLOADED|
   PRACTICE_STARTED|PRACTICE_COMPLETED|REREGISTRATION_STARTED|REREGISTRATION_COMPLETED`), material_id,
   practice_test_id, exam_id, `source` (`CLIENT|SERVER`), `metadata` jsonb (small, allowlisted keys, no PII),
   created_at. `POST /student/engagement/events` accepts ONLY client-reportable types
   (`NOTIFICATION_DISPLAYED`, `NOTIFICATION_OPENED`, `MATERIAL_VIEWED`, `MATERIAL_DOWNLOADED`,
   `PRACTICE_STARTED`) and validates that the referenced campaign/notification/material belongs to a
   notification the student actually received (else 404) and that the material is visible to them; rate
   limit; deduplicated per (student, type, subject, minute). Email delivered/opened/clicked/SMS delivered are
   NOT accepted from the client. Server-recorded: PRACTICE_COMPLETED and REREGISTRATION_* come from the
   sources of truth (reattempt registrations, practice attempts) by the sweep/metrics step, never from the
   client.
8. **Attribution**: an action counts for a campaign when it happens within `attributionDays` (campaign
   setting, default 14, 1..60) after a notification of that campaign was SENT to the student. Re-registration
   started = a REATTEMPT `exam_registrations` row created (any non-CANCELLED status); completed = status
   REGISTERED. Each student counts once per campaign per metric.
9. **Metrics** (`GET /admin/engagement/metrics`): filters `campaignId?`, `from`, `to` (dates, org time zone,
   max 366 days), `channel?`, `groupBy?` (`CAMPAIGN|CHANNEL|DAY`). Computed from a **summary table**
   `engagement_metrics_daily` (organization_id, day, campaign_id, channel, counts: `audience`, `queued`,
   `sent`, `delivered`, `opened`, `clicked`, `failed`, `material_views`, `practice_starts`,
   `practice_completions`, `reregistration_started`, `reregistration_completed`) refreshed by the sweep
   (idempotent upsert for today and the last 2 days; a `POST /admin/engagement/metrics/refresh` for
   `manage` is optional). The endpoint never scans raw events for ranges. Rates are percentages with 2
   decimals, 0 when the denominator is 0: `deliveryRate = delivered/sent`, `openRate = opened/delivered`
   (email only for the open rate), `clickRate = clicked/delivered`, `reRegistrationConversionRate =
   reregistrationCompleted/audience`. Responses contain ONLY counts and rates: no names, emails, phone numbers,
   payment or auth data, no provider ids.
10. **Student reminders** `GET /student/exams/level-1/reattempt/reminders`: the signed-in student's upcoming
    scheduled reminders for their next eligible cycle: `[{ campaignId, campaignName, dueOn, daysBefore,
    channels, status: SCHEDULED|SENT|SKIPPED }]` derived from active UPCOMING_REATTEMPT campaigns, the
    student's preferences and the server time; empty when not eligible.
11. **Audit** (`audit.record`): `engagement.campaign.created|updated|status-changed`,
    `engagement.material-reminder.triggered`, `engagement.preferences.updated`,
    `engagement.run.failed` (campaign execution/delivery failures also log with the correlation id and the
    campaign id, never student contact data). Notification content and recipients are not copied into audit.
12. **Security**: provider credentials stay server side (already env vars); no endpoint returns them. All
    admin reads/writes tenant-scoped. Campaign text is validated and escaped on render; in-app `link` is an
    app path only (`isInAppLink`). A student sees only their own notifications.
13. **Seeds/migration**: migration `202612230001_engagement_campaigns.ts` (tables, indexes incl. unique
    idempotency key, cooldown lookup `(campaign_id, student_id, queued_at desc)`, permissions inserted for the
    roles, new event types if they live in a table, `in_app_engagement` column). Seed
    `070_demo_engagement.ts` (local/development only, idempotent, demo org only): one DRAFT-free example of
    each trigger type in PAUSED status using the demo improvement student, plus a few synthetic notifications
    and events. **Neither agent may run `db:migrate`, `db:seed` or integration tests against a database**: the
    `.env` points at a shared remote database used by colleagues. Verify with `typecheck`, `lint` and unit
    tests only; integration tests are written but must stay skipped without `TEST_DATABASE_URL`.

## Endpoints

| Method | Path | Who / permission | Notes |
| --- | --- | --- | --- |
| GET | `/admin/engagement-campaigns` | `engagement-campaigns:read` | `?page&pageSize&status&triggerType&q`; each item has a performance summary `{ sent, delivered, opened, reRegistrationCompleted }` |
| POST | `/admin/engagement-campaigns` | `…:manage` | body per decision 2; 201; returns the campaign |
| GET | `/admin/engagement-campaigns/options` | `…:read` | trigger types with their config shapes, channels, event templates, statuses, frequencies, limits |
| GET | `/admin/engagement-campaigns/:campaignId` | `…:read` | campaign plus last runs (max 10) |
| PUT | `/admin/engagement-campaigns/:campaignId` | `…:manage` | full replace of editable fields, `version` optimistic check (409 `CAMPAIGN_VERSION_CONFLICT`) |
| PATCH | `/admin/engagement-campaigns/:campaignId/status` | `…:manage` | `{ status: ACTIVE|PAUSED }`; ACTIVE needs valid config (422 `CAMPAIGN_INVALID`) |
| POST | `/admin/engagement-campaigns/material-reminder/trigger` | `…:manage` | `{ materialId, campaignId? }` manual run for a published material; idempotent; returns `{ runId, targetCount, queuedCount }` |
| GET | `/admin/engagement/metrics` | `engagement-metrics:read` | decision 9 |
| GET | `/student/engagement/notifications` | `engagement:use` | `?page&pageSize&unread`; `{ id, campaignId, channel, title, message, link, status, receivedAt, openedAt }` of the student's IN_APP engagement notifications plus `meta.unreadCount` |
| POST | `/student/engagement/notifications/:id/open` | `engagement:use` | marks opened (sets OPENED, records the event, marks the underlying in-app notification read), idempotent, returns `{ link }` to navigate to |
| POST | `/student/engagement/events` | `engagement:use` | decision 7, 204 |
| GET | `/student/communication-preferences` | `engagement:use` | `{ email, sms, inApp }` |
| PUT | `/student/communication-preferences` | `engagement:use` | `{ email, sms, inApp }` booleans, all required; audited; returns the saved values |
| GET | `/student/exams/level-1/reattempt/reminders` | `engagement:use` | decision 10 |

Error codes (add to `app-error.ts`, snake the repo way): `CAMPAIGN_NOT_FOUND` 404, `CAMPAIGN_INVALID` 422,
`CAMPAIGN_VERSION_CONFLICT` 409, `CAMPAIGN_NAME_TAKEN` 409 (unique per organization, case-insensitive),
`ENGAGEMENT_NOTIFICATION_NOT_FOUND` 404, `ENGAGEMENT_EVENT_REJECTED` 400, `MATERIAL_NOT_ELIGIBLE` 422.

Metrics response shape (single campaign or all): `{ data: { totals: { audience, queued, sent, delivered,
opened, clicked, failed, materialViews, practiceStarts, practiceCompletions, reRegistrationStarted,
reRegistrationCompleted, deliveryRate, openRate, clickRate, reRegistrationConversionRate }, byChannel:
[{ channel, sent, delivered, opened, clicked, failed, deliveryRate, openRate, clickRate }], byCampaign:
[{ campaignId, name, ...same counts and rates }], byDay: [{ day, sent, delivered, opened, clicked,
reRegistrationCompleted }] }, meta: { from, to, generatedAt } }`.

## Frontend scope

Admin (permission-gated nav, `FEATURE_MODULES` registry): campaign list (filters, status chip, performance
summary, pause/resume toggle with confirmation), create/edit form (target, trigger with the per-type config
editor, channels, template event with a link to the existing template screens, in-app text, cadence,
cooldown, caps, dates, status), campaign detail with recent runs, and an engagement dashboard (filters:
campaign, date range, channel; KPI tiles, channel table, campaign table, daily trend chart). Student: a
notification centre for engagement messages (unread state; opening marks opened then navigates to the
material, practice test or re-registration route, taken from `link`, never built from user input), a
communication-preferences page (email / SMS / in-app switches with plain wording that exam, payment and
security messages are always sent), and an "upcoming reminders" panel in the re-attempt area (data from the
reminders endpoint, rendered as returned). Client events are reported via the service with the endpoint above
only for the allowed types. Repo front-end rules apply (tokens-only CSS, no cross-feature imports, endpoints in
`services/endpoints`, parsers + tests, `useNotify`, React Query, dates shown in the organization time zone).

## As built (backend)

Module `src/modules/engagement` (three `AppModule`s: `engagement-campaigns` at `/admin/engagement-campaigns`,
`engagement-metrics` at `/admin/engagement`, `engagement-student` at `/student`), migration
`202612230001_engagement_campaigns`, seed `070_demo_engagement` (local/development, five PAUSED campaigns, not run).
All routes are under `/api/v1`. Responses use the usual envelope `{ data }`, lists `{ data, meta.pagination }`.

### Final shapes

- Campaign: `{ id, name, description, target { studentStatus, categoryIds, schoolIds }, triggerType,
  triggerConfig, channels, templateEvent, inApp { title, message } | null, cadence { frequency,
  maxMessagesPerPeriod }, cooldownHours, maxMessagesPerStudentPerPeriod, attributionDays, startDate, endDate,
  status, version, createdAt, updatedAt, createdBy, updatedBy }`. `studentStatus` is one of
  `LEVEL_1_NOT_QUALIFIED | UPCOMING_REATTEMPT | REATTEMPT_ELIGIBLE | NO_RECENT_ACTIVITY`. `startDate` and `endDate`
  (`YYYY-MM-DD`) are both required. `templateEvent` is optional in the body and defaults to the trigger's event;
  a different event is `CAMPAIGN_INVALID`. Cadence defaults to WEEKLY/3, cooldown 72 h, cap 4, attribution 14 days.
- `GET /admin/engagement-campaigns`: campaign plus `performance { sent, delivered, opened, reRegistrationCompleted }`
  per item. `POST` (201), `PUT` (needs `version`) and `PATCH .../status` return the campaign.
  `GET .../:campaignId` returns the campaign plus `performance` and `runs[] { id, kind (SCHEDULED|MANUAL), runAt,
  finishedAt, targetCount, queuedCount, skippedCount, failedCount, status (RUNNING|COMPLETED|FAILED), error }` (max 10).
- `GET .../options`: `{ triggerTypes[{ code, label, description, templateEvent, configShape, defaultConfig }],
  channels[{ code, label }], studentStatuses[{ code, label }], templateEvents[{ code, label, triggerType }],
  statuses, frequencies, limits, defaults { cadence, cooldownHours, maxMessagesPerStudentPerPeriod,
  attributionDays } }`.
- Trigger configs: `NO_ACTIVITY` and `PRACTICE_REMINDER` `{ inactiveDays: number[] }` (1 to 5 steps),
  `UPCOMING_REATTEMPT` `{ daysBefore: number[], anchor: EXAM_DATE|REGISTRATION_DEADLINE }`,
  `NEW_MATERIAL` `{ lookbackHours }` (default 24), `REATTEMPT_REGISTRATION_OPEN` `{}`.
- `POST .../material-reminder/trigger` body `{ materialId, campaignId? }`, 200 `{ runId, targetCount, queuedCount }`.
  Runs synchronously. A material students cannot see is 422 `MATERIAL_NOT_ELIGIBLE`.
- `GET /admin/engagement/metrics?campaignId&from&to&channel&groupBy`: `{ data { totals, byChannel, byCampaign, byDay },
  meta { from, to, generatedAt } }` with the fields of the contract above. Default range is the last 30 days
  (max 366). With `groupBy` only that breakdown is filled, the other two are `[]`. `byDay` has an entry for every
  day of the range. `POST /admin/engagement/metrics/refresh` body `{ from?, to? }` returns `{ from, to, refreshedAt }`.
- `GET /student/engagement/notifications?page&pageSize&unread`: `data[{ id, campaignId, channel, title, message,
  link, status, receivedAt, openedAt }]`, `meta { pagination, unreadCount }`. Only the student's own in-app rows.
- `POST /student/engagement/notifications/:id/open`: 200 `{ link }` (an app path or null); another student's id is 404
  `ENGAGEMENT_NOTIFICATION_NOT_FOUND`.
- `POST /student/engagement/events`: 204. Body `{ eventType, campaignId?, notificationId?, materialId?,
  practiceTestId?, examId?, metadata? }`. The client may send `NOTIFICATION_DISPLAYED`, `NOTIFICATION_OPENED`,
  `MATERIAL_VIEWED`, `MATERIAL_DOWNLOADED`, `PRACTICE_STARTED`; `PRACTICE_COMPLETED`, `REREGISTRATION_STARTED` and
  `REREGISTRATION_COMPLETED` are server-only (400 `ENGAGEMENT_EVENT_REJECTED`); unknown types are 400
  `VALIDATION_FAILED`. Duplicates in the same minute are ignored. Rate limited per student.
- `GET|PUT /student/communication-preferences`: `{ email, sms, inApp }`. `sms: true` also sets the existing
  `promotional` opt-in; GET reports `sms` true only when both are on, and false when the student never saved a choice.
- `GET /student/exams/level-1/reattempt/reminders`: `[{ campaignId, campaignName, dueOn, daysBefore, channels,
  status: SCHEDULED|SENT|SKIPPED }]`.

### Jobs and settings

Jobs (module `jobs`, run by the existing polling worker, off when `ENGAGEMENT_WORKER_ENABLED=false`):
`engagement-campaign-sweep` (every `ENGAGEMENT_SWEEP_INTERVAL_MINUTES`, default 15; runs ACTIVE campaigns inside their
dates, ends campaigns past their end date, cancels queued messages of paused or ended ones), `engagement-status-sync`
(every 5 minutes, batches of 500: copies email, SMS and in-app status into the engagement rows) and
`engagement-metrics-refresh` (every 30 minutes: idempotent upsert of `engagement_metrics_daily` and the server-side
events). Env: `ENGAGEMENT_WORKER_ENABLED` (true), `ENGAGEMENT_SWEEP_INTERVAL_MINUTES` (15), `ENGAGEMENT_SWEEP_BATCH_SIZE`
(200), `ENGAGEMENT_EVENTS_RATE_LIMIT_MAX` (120), `ENGAGEMENT_EVENTS_RATE_LIMIT_WINDOW_MS` (60000). One run per campaign at
a time is enforced by a partial unique index.

### Deviations and decisions

- Email open and click counts stay 0: the email module stores no open or click events. Only in-app opens (and SMS READ)
  are real, so `openRate` is defined for EMAIL only and is based on email data.
- In-app rows are created as SENT with `delivered_at` set. They reuse the existing notification categories
  (STUDY_MATERIAL, IMPROVEMENT_PLAN, REATTEMPT_REMINDER); the category CHECK constraint is unchanged.
- SMS is promotional: it needs the `sms` switch and the promotional opt-in. Mandatory messages (OTP, payment, security)
  are unaffected. Default SMS templates are inserted as DRAFT (DLT approval is required); default email templates are
  ACTIVE, for existing organizations only.
- `NEW_MATERIAL` sends at most one material per student per pass (the newest visible one not yet sent). The scheduled
  cursor moves only after a run without failures.
- Metrics are cohorted by the day a message was queued; the refresh window is `attributionDays + 2` days.
- `UPCOMING_REATTEMPT` sends only the latest reached offset per cycle (a job that was down never replays older ones).
- Campaign dates and the period caps use the organization time zone (`PUBLIC_SITE_TIME_ZONE`). Weeks start on Monday.
- Both dates are required (the end date is not nullable).

### Hooks added to other modules

`MessageNotificationQueue.cancelQueued` and `MessageNotificationsRepository.cancelQueued` (QUEUED to EXPIRED);
`notification_preferences.in_app_engagement` column and its table type; `ReattemptEligibility.upcomingCycles`;
config and env schema; error codes; email and SMS event catalogs (five `ENGAGEMENT_*` events); permission matrix and
`docs/rbac.md` (`engagement-campaigns:read|manage`, `engagement-metrics:read` for ORGANIZATION_ADMIN and PORTAL_ADMIN,
`engagement:use` for STUDENT); `modules/index.ts`.

### Not done

- The integration test `tests/integration/engagement.test.ts` was written but never run (no database was used).
- Email open and click tracking (see above); a PRACTICE_REMINDER with in-app deep link to a specific test.
- No separate "send now" for non-material campaigns; the sweep does it.
