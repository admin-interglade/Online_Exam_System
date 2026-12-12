# Broadcast announcements and exam reminders API

Backend module `src/modules/broadcasts` (migration `202612070003`). A Portal Admin sends an
announcement to a group of students by email, SMS and in-app notification, now or at a scheduled
time, and follows its delivery. The same module holds the automatic exam reminder settings and
the job that sends the reminders. Frontend: `features/broadcasts/` (`/app/broadcasts`).

The requirement names the paths `/api/admin/broadcasts...`. They are served under the API version
prefix, like every other endpoint: `/api/v1/admin/broadcasts...`. Responses use the standard
envelope (`{ data, meta? }`), `page` / `pageSize` pagination (not `limit`) and UUID ids. Rules
marked **To confirm** were decided here and await business sign-off.

## Endpoints

| Operation           | Method and path                                               |
| ------------------- | ------------------------------------------------------------- |
| Form options        | `GET /api/v1/admin/broadcasts/target-options`                 |
| Preview audience    | `POST /api/v1/admin/broadcasts/preview`                       |
| List                | `GET /api/v1/admin/broadcasts?page=1&pageSize=20&status=ALL`  |
| Send now / schedule | `POST /api/v1/admin/broadcasts`                               |
| Details             | `GET /api/v1/admin/broadcasts/:broadcastId`                   |
| Change scheduled    | `PUT /api/v1/admin/broadcasts/:broadcastId`                   |
| Cancel scheduled    | `POST /api/v1/admin/broadcasts/:broadcastId/cancel`           |
| Delivery statistics | `GET /api/v1/admin/broadcasts/:broadcastId/statistics`        |
| Failed deliveries   | `GET /api/v1/admin/broadcasts/:broadcastId/failed-deliveries` |
| Reminder settings   | `GET` / `PUT /api/v1/admin/exam-reminders/settings`           |

All are Portal Admin only. `broadcasts:read` covers the reads; `broadcasts:manage` covers
preview, create, update, cancel and the reminder settings. The organization comes from the
session; another organization's broadcast answers 404. `PUT`, `statistics`, `failed-deliveries`
and the reminder settings were not in the requirement's path list.

## Audience

`targetType` and the id lists it uses:

| `targetType`  | Lists                                                      | Students                                   |
| ------------- | ---------------------------------------------------------- | ------------------------------------------ |
| `ALL`         | none                                                       | every active student of the organization   |
| `SCHOOL`      | `schoolIds`                                                | students of those schools                  |
| `CATEGORY`    | `categoryIds`                                              | students in those categories               |
| `LEVEL`       | `examLevelIds`                                             | students registered for an exam of a level |
| `COMBINATION` | at least two of `schoolIds`, `categoryIds`, `examLevelIds` | students who match every list given        |

A list the target type does not use must be empty (400). Every id must belong to the
organization (400). Only students whose account is `ACTIVE` are included.

The audience is always computed by the backend from these criteria: for the preview, when the
broadcast is saved (an estimate, `totalRecipients`), and again when it is sent. No endpoint
accepts or returns a list of students.

**To confirm:** students have no exam level of their own, so `LEVEL` means "has a registration
that is not cancelled for an exam of that level". A scheduled broadcast's audience is worked out
when it is sent, so students who join the group before then are included.

## Preview

`POST /preview` with `{ targetType, schoolIds?, categoryIds?, examLevelIds?, channels }`:

```json
{
  "totalEligible": 250,
  "channels": [
    { "channel": "EMAIL", "label": "Email", "eligible": 245, "ready": true, "issue": null },
    {
      "channel": "SMS",
      "label": "SMS",
      "eligible": 230,
      "ready": false,
      "issue": "SMS is switched off. Messages will not be sent."
    },
    { "channel": "IN_APP", "label": "In-app", "eligible": 250, "ready": true, "issue": null }
  ],
  "generatedAt": "2026-12-07T06:30:00.000Z"
}
```

`eligible` leaves out students who opted out of the channel and, for SMS, students without a
valid mobile number. `ready: false` means nothing can be sent on the channel now: there is no
active template for the event "Broadcast announcement" (email templates, SMS templates), or SMS is
switched off. The broadcast can still be sent; those deliveries are reported as not sent.

## Create

```json
{
  "title": "Upcoming examination announcement",
  "message": "Level 1 examination will be conducted next week.",
  "targetType": "SCHOOL",
  "schoolIds": ["…"],
  "channels": ["EMAIL", "IN_APP"],
  "sendMode": "SCHEDULED",
  "scheduledDate": "2026-12-20",
  "scheduledTime": "10:00",
  "clientRequestId": "…"
}
```

- `title` up to 200 characters, `message` up to 2000 (plain text), at least one channel.
- `sendMode: "IMMEDIATE"` answers with status `PROCESSING`; `"SCHEDULED"` needs `scheduledDate`
  and `scheduledTime` and answers with `SCHEDULED`. The date and time are in the organization
  time zone (`timeZone` in the options and the details) and must be at least a minute ahead.
- Everything is validated again here, whatever the preview said. An audience without students is
  refused (400).
- `clientRequestId` (a UUID per form submission) makes a repeated submit return the first
  broadcast with 200 instead of creating another (201).

The request never waits for the sending: a background job does it in both modes.

## Statuses and actions

| Status       | Meaning                                                             |
| ------------ | ------------------------------------------------------------------- |
| `SCHEDULED`  | Waiting for its time. Can be changed and cancelled.                 |
| `PROCESSING` | Recipients are being worked out, or deliveries are still in a queue |
| `COMPLETED`  | Every delivery has left the queue (sent, delivered or failed)       |
| `CANCELLED`  | Cancelled before processing started; nothing was sent               |
| `FAILED`     | Processing could not finish (reserved; a failed run is retried)     |

`allowedActions` (`EDIT`, `CANCEL`) in the list and the details says what the signed-in user may
do now. `PUT` and `cancel` answer 409 once processing has started; cancelling a cancelled
broadcast returns it unchanged. `PUT` takes the same fields as create without `sendMode` and
`clientRequestId`; the broadcast stays scheduled.

## Processing

The job claims one due broadcast (`FOR UPDATE SKIP LOCKED`), resolves the audience, and for each
student and channel writes a `broadcast_recipients` row and hands the notification to the
existing service in the same transaction:

- **Email**: `EmailNotificationQueue`, event `BROADCAST_ANNOUNCEMENT` (placeholders `title`,
  `message`, `studentName`, `schoolName`).
- **SMS**: `MessageNotificationQueue`, event `BROADCAST_ANNOUNCEMENT`.
- **In-app**: `NotificationPublisher`, category `ANNOUNCEMENT`.

The recipient row is unique per broadcast, student and channel, and the queues have their own
idempotency keys, so a run repeated after a crash notifies nobody twice. The email and SMS
queues apply the students' preferences, choose the template and deliver with retries; their
notification rows carry the delivery status, and the statistics are read from them live.

## Statistics

```json
{
  "status": "COMPLETED",
  "channels": ["EMAIL", "SMS", "IN_APP"],
  "totalRecipients": 250,
  "recipientsResolved": true,
  "totals": {
    "total": 750,
    "successful": 700,
    "delivered": 650,
    "failed": 40,
    "pending": 10,
    "deliveryRate": 93.3,
    "failureRate": 5.3
  },
  "email": { "total": 250, "queued": 5, "sent": 230, "delivered": 200, "failed": 15, "skipped": 5 },
  "sms": { "total": 250, "queued": 5, "sent": 220, "delivered": 200, "failed": 25, "skipped": 10 },
  "inApp": { "created": 250, "read": 120, "unread": 130 }
}
```

- `totals.total` counts deliveries: one per student and channel. `successful + failed + pending
= total`.
- `sent` includes the delivered ones. `successful` = sent by email or SMS, or created in the app.
- `failed` includes `skipped`: deliveries that were never queued (no active template, the student
  opted out, the channel is off, no valid number).
- `deliveryRate` = successful / total, `failureRate` = failed / total, one decimal, `null` when
  there are no deliveries. A channel the broadcast does not use is `null`.
- The list's `sentCount`, `deliveredCount`, `failedCount` are the same numbers.

`GET …/failed-deliveries?channel=&page=&pageSize=` lists the failed and skipped deliveries:
student name, channel, masked contact, `state` (`FAILED` / `SKIPPED`), `reason`, the linked
notification's status and automatic retry count, and its id (`emailNotificationId` /
`messageNotificationId`) for the notification history, where a failed SMS can be retried.

## Exam reminders

`GET` / `PUT /admin/exam-reminders/settings`:
`{ enabled, intervalsHours: [72, 24, 2], channels: ["EMAIL", "IN_APP"] }`. Up to 5 distinct
intervals of 1 to 720 hours; when enabled, at least one interval and one channel.

A job reminds every student with a `CONFIRMED` registration for an exam that is `SCHEDULED` or
`PUBLISHED`, at each interval before `starts_at`, through the email and SMS queues (event
`EXAM_REMINDER`) and as an in-app notification (category `EXAM_REMINDER`).

- Each exam, start time and interval is handled once (`exam_reminder_dispatches`), so a reminder
  is never repeated.
- When several intervals are due together (for example right after reminders are enabled), only
  the shortest is sent.
- A rescheduled exam has a new start time and is reminded again.
- Nothing is sent once the exam has started.

**To confirm:** which registrations and exam statuses are reminded, that a student who registers
after an interval has passed does not get that reminder, and the wording of the in-app reminder.

## Audit

`broadcasts.broadcast.created`, `.updated`, `.cancelled`, `.processed`, `.completed`,
`exam-reminders.settings.updated`, `exam-reminders.reminder.sent`.
