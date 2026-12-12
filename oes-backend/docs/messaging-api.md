# SMS and WhatsApp notifications API

Backend modules `src/modules/sms-templates` and `src/modules/message-notifications` (migration
`202612070002`). A Portal Admin manages SMS templates, the WhatsApp template mapping and the
channel configuration; business modules queue messages; a background job sends them; provider
callbacks update the delivery status; administrators read the dashboard and the history; students
manage their preferences and read their own history.

The requirement did not give API paths. These are the paths this implementation defines, under
the API version prefix like every other endpoint. Responses use the standard envelope
(`{ data, meta? }`), `page` / `pageSize` pagination and UUID ids. Rules marked **To confirm**
were decided here and await business sign-off.

Only mock providers exist (`MockSmsProvider`, `MockWhatsAppProvider`). No business event queues a
message yet: OTP, results, payments and exam scheduling call
`MessageNotificationQueue.enqueue(...)` when they are wired. The existing OTP flow of the auth
module is unchanged.

## Endpoints

| Operation                          | Method and path                                                  | Who                         |
| ---------------------------------- | ---------------------------------------------------------------- | --------------------------- |
| SMS template form options          | `GET /api/v1/admin/sms-templates/options`                        | Portal Admin                |
| Validate + preview unsaved content | `POST /api/v1/admin/sms-templates/preview`                       | Portal Admin                |
| List SMS templates                 | `GET /api/v1/admin/sms-templates`                                | Portal Admin                |
| Create SMS template                | `POST /api/v1/admin/sms-templates`                               | Portal Admin                |
| SMS template details               | `GET /api/v1/admin/sms-templates/:templateId`                    | Portal Admin                |
| Update SMS template                | `PUT /api/v1/admin/sms-templates/:templateId`                    | Portal Admin                |
| Activate / deactivate              | `PATCH /api/v1/admin/sms-templates/:templateId/status`           | Portal Admin                |
| Version history                    | `GET /api/v1/admin/sms-templates/:templateId/versions`           | Portal Admin                |
| Preview a saved template           | `POST /api/v1/admin/sms-templates/:templateId/preview`           | Portal Admin                |
| WhatsApp templates                 | `GET /api/v1/admin/whatsapp-templates`                           | Portal Admin                |
| Refresh from the provider          | `POST /api/v1/admin/whatsapp-templates/sync`                     | Portal Admin                |
| Map / activate a WhatsApp template | `PATCH /api/v1/admin/whatsapp-templates/:templateId`             | Portal Admin                |
| Filter options                     | `GET /api/v1/admin/message-notifications/options`                | Organization / Portal Admin |
| Dashboard metrics                  | `GET /api/v1/admin/message-notifications/summary`                | Organization / Portal Admin |
| Delivery history                   | `GET /api/v1/admin/message-notifications`                        | Organization / Portal Admin |
| Notification details               | `GET /api/v1/admin/message-notifications/:notificationId`        | Organization / Portal Admin |
| Retry a failed message             | `POST /api/v1/admin/message-notifications/:notificationId/retry` | Portal Admin                |
| Channel configuration              | `GET /api/v1/admin/notification-channels`                        | Organization / Portal Admin |
| Change channel configuration       | `PUT /api/v1/admin/notification-channels`                        | Portal Admin                |
| Own preferences                    | `GET` / `PUT /api/v1/student/notification-preferences`           | Student                     |
| Own history                        | `GET /api/v1/student/notification-history` (+ `/options`)        | Student                     |
| Provider delivery callbacks        | `POST /api/v1/webhooks/messaging/delivery-events`                | Provider (signed)           |

## Access

| Permission                        | Granted to                       | Used by                               |
| --------------------------------- | -------------------------------- | ------------------------------------- |
| `message-templates:read`          | Portal Admin                     | SMS and WhatsApp template reads       |
| `message-templates:manage`        | Portal Admin                     | create, update, status, sync, mapping |
| `message-notifications:read`      | Organization Admin, Portal Admin | options, summary, history, details    |
| `message-notifications:retry`     | Portal Admin                     | retry                                 |
| `notification-channels:read`      | Organization Admin, Portal Admin | channel configuration                 |
| `notification-channels:manage`    | Portal Admin                     | change channel configuration          |
| `notification-preferences:manage` | Student                          | own preferences                       |
| `notification-history:read`       | Student                          | own history                           |

Routes also check the role. The organization comes from the session; another organization's
record answers 404; school-scoped sessions get 403. A student's endpoints always use the
signed-in user: no request field selects whose data is read or written.

**To confirm:** the requirement says "Portal Admin" for the dashboard and history. Organization
Admins can read them too here (as with email history), but cannot retry or change anything.

## Security rules

- **Credentials.** Provider API keys, secrets and the webhook secret are deployment environment
  variables. No endpoint returns them or accepts them; the channel endpoints carry only the
  provider's name, the switches, the SMS sender ID and the DLT entity ID. `PUT` rejects any other
  field (400).
- **Phone numbers** are masked in every response (`********3210`). The `recipient` filter accepts
  digits of the number or a user id.
- **Placeholder values** (`payload`) are never returned. For sensitive events (one-time
  passwords) they are deleted from the database as soon as the message leaves the queue, the
  caller's description is replaced by the fixed event label, the message is never retried
  manually, and it never falls back to email.
- **Provider error text** is not stored for failed sends: a failure is stored as an error kind
  and fixed wording.
- Template changes, status changes, channel changes, WhatsApp syncs and mappings, manual retries,
  preference changes and final delivery failures are written to the audit log.

## Events

`GET /admin/sms-templates/options` lists them with their placeholders.

| Event                       | Mandatory | Sensitive | Promotional | Email fallback            |
| --------------------------- | --------- | --------- | ----------- | ------------------------- |
| `OTP_VERIFICATION`          | yes       | yes       |             | no (expires after 10 min) |
| `SECURITY_ALERT`            | yes       |           |             | no                        |
| `REGISTRATION_CONFIRMATION` |           |           |             | yes                       |
| `PAYMENT_SUCCESS`           |           |           |             | yes                       |
| `PAYMENT_FAILED`            |           |           |             | yes                       |
| `EXAM_SCHEDULE`             |           |           |             | yes                       |
| `EXAM_REMINDER`             |           |           |             | yes                       |
| `EXAM_RESULT`               |           |           |             | yes                       |
| `BROADCAST_ANNOUNCEMENT`    |           |           |             | no                        |
| `PROMOTIONAL_MESSAGE`       |           |           | yes         | no                        |

**To confirm:** this event list, which events are mandatory, and which fall back to email.

## SMS templates

One template per organization, event type and language (409 `SMS_TEMPLATE_EXISTS`). Templates are
versioned like email templates: a save that changes the content of a version that was ever active
creates a new version; at most one version is active. Statuses: `DRAFT`, `ACTIVE`, `INACTIVE`.
A save accepts `DRAFT` or `INACTIVE`; `ACTIVE` is reached only through `PATCH …/status`.

Body of create: `{ eventType, language, templateText, templateName?, dltTemplateId?,
dltApprovedText?, status? }`. Update: the same without `eventType` and `language`, plus
`baseVersion?` (409 when someone else saved a newer version).

Every template response carries `validation`:

```json
{
  "valid": false,
  "characterCount": 71,
  "encoding": "GSM_7",
  "segments": 1,
  "usedPlaceholders": ["studentName"],
  "unsupportedPlaceholders": ["nope"],
  "invalidPlaceholders": [],
  "missingRequiredPlaceholders": ["examName", "resultUrl"],
  "dltValidation": { "valid": false, "message": "A DLT template ID is required before activation." }
}
```

- Placeholders are `{{name}}`. Unsupported, malformed and missing required placeholders make the
  template invalid.
- `characterCount`, `encoding` and `segments` describe the message rendered with the sample
  values, counted as an operator does (GSM-7: 160 / 153 per part, extended characters count
  twice; Unicode: 70 / 67).
- DLT: when `SMS_DLT_REQUIRED` is on (default) a DLT template ID is required. Its format is 4 to
  30 letters, digits, hyphens or underscores. When `dltApprovedText` is given (the operator's
  approved text with `{#var#}`), the template text must match it apart from the variables.
- Activation runs the same validation; an invalid template answers 422 `SMS_TEMPLATE_INVALID`
  with the issues in `details`.

**To confirm:** the DLT check is structural (ID present, format, optional approved-text match).
No operator API is called, because none is integrated.

## WhatsApp templates

Templates are created and approved at the provider. `POST …/sync` copies the provider's list:
name, language, body, variable count and `approvalStatus` (`APPROVED`, `PENDING`, `REJECTED`,
`PAUSED`). The approval status is never a request field. `PATCH …/:templateId` takes
`{ eventType, variables, isActive }`: the event the template is used for and the event
placeholder behind each `{{1}}`, `{{2}}` …. Activation is refused (400 with the reasons in
`details`, also returned as `activationBlockers`) unless the provider lists and approves the
template, an event is linked, and every variable maps to a placeholder of that event. One active
template per event and language. A template the provider stops listing, or whose variable count
changes, is switched off by the next sync. Sensitive events cannot be linked.

`WHATSAPP_INTEGRATION_ENABLED` (default `false`) says whether the deployment has a WhatsApp
provider. When it is off: the list answers `available: false` with no templates, and sync,
mapping and enabling the channel answer 409 `CHANNEL_UNAVAILABLE`.

## Channel configuration

```json
{
  "sms": {
    "enabled": true,
    "provider": "mock",
    "senderId": "OESEXM",
    "dltEntityId": "1101234567890",
    "dltRequired": true,
    "dltStatus": "CONFIGURED",
    "activeTemplateCount": 2
  },
  "whatsapp": {
    "available": true,
    "enabled": false,
    "provider": "mock",
    "approvedTemplateCount": 2,
    "activeTemplateCount": 1
  },
  "webhook": {
    "status": "HEALTHY",
    "lastReceivedAt": "2026-12-07T06:00:00.000Z",
    "lastProvider": "mock"
  },
  "updatedAt": "2026-12-07T05:00:00.000Z",
  "updatedBy": "Asha Rao",
  "canManage": true
}
```

`PUT` body: `{ sms: { enabled, senderId, dltEntityId }, whatsapp: { enabled } }`. Sender ID: 3 to
11 letters or digits. DLT entity ID: 6 to 25 digits. Enabling SMS while DLT is required needs
both. `dltStatus`: `NOT_REQUIRED`, `CONFIGURED`, `INCOMPLETE`. `webhook.status`:
`NOT_CONFIGURED` (no `MESSAGING_WEBHOOK_SECRET`), `WAITING` (no callback yet), `HEALTHY` (a signed
callback in the last 24 hours), `STALE`. Both channels are off until an admin enables them.

## Delivery

`MessageNotificationQueue.enqueue(db, { organizationId, channel, eventType, language?, recipient:
{ userId?, phone, name? }, data, description?, reference?, idempotencyKey, maxAttempts })` writes
one `QUEUED` row, or returns `{ queued: false, reason }`:

| Reason               | Meaning                                                             |
| -------------------- | ------------------------------------------------------------------- |
| `CHANNEL_DISABLED`   | The organization switched the channel off                           |
| `INVALID_RECIPIENT`  | The number is not E.164 (`+919876543210`)                           |
| `OPTED_OUT`          | The recipient's preferences exclude it (never for mandatory events) |
| `NO_ACTIVE_TEMPLATE` | No active SMS template / no active, approved WhatsApp template      |

The same `idempotencyKey` queues one message. The template is pinned when the message is queued.

| Status      | Meaning                                                                  |
| ----------- | ------------------------------------------------------------------------ |
| `QUEUED`    | Waiting for the delivery job, or for the next automatic retry            |
| `SENT`      | Accepted by the provider                                                 |
| `DELIVERED` | The provider reported delivery                                           |
| `READ`      | The recipient read it (WhatsApp)                                         |
| `FAILED`    | Not sent after all attempts, or the provider reported a delivery failure |
| `EXPIRED`   | No longer useful before it could be sent, or expired at the provider     |
| `REJECTED`  | The provider refused the message itself                                  |

`BOUNCED` is an email status; it appears only for email rows of the student history and as the
status of a fallback email.

Temporary provider failures are retried up to `MESSAGING_MAX_ATTEMPTS` (3) with a delay that
doubles from `MESSAGING_RETRY_BASE_SECONDS` (30). The provider receives the same idempotency key
on every automatic retry. Every attempt and every status change is recorded
(`attempts`, `statusHistory` in the details).

**Manual retry.** `POST …/:notificationId/retry` re-queues a `FAILED` message for one more send,
at most `MESSAGING_MANUAL_RETRY_LIMIT` (3) times. It answers 409 for any other status, for
sensitive events, and past the limit. `allowedActions: ["RETRY"]` in the list and the details
tells the client when the action is available to the signed-in user.

**Email fallback.** When a message of an event with email fallback ends in `FAILED`, `EXPIRED` or
`REJECTED`, the same event is queued as an email in the same transaction. `fallback` in the
responses:

| `fallback.status` | Meaning                                                                 |
| ----------------- | ----------------------------------------------------------------------- |
| `NOT_REQUIRED`    | The message did not fail, or the event has no fallback                  |
| `QUEUED`          | The email is waiting or being sent                                      |
| `SENT`            | The email was sent or delivered                                         |
| `FAILED`          | The email failed or bounced, or could not be queued (`fallback.detail`) |

`fallback.emailNotificationId` opens the email in the email notification history.

**To confirm:** the retry counts and delays, the manual retry limit, and that `REJECTED` and
`EXPIRED` messages cannot be retried manually.

## Provider callbacks

`POST /api/v1/webhooks/messaging/delivery-events`, body
`{ provider, events: [{ eventId, type, providerMessageId, occurredAt, reason? }] }` with `type`
one of `DELIVERED`, `READ`, `FAILED`, `REJECTED`, `EXPIRED`. Headers `X-OES-Timestamp` (Unix
seconds) and `X-OES-Signature` (hex HMAC-SHA256 of `<timestamp>.<raw body>` with
`MESSAGING_WEBHOOK_SECRET`). 401 for a missing or wrong signature, 503 while no secret is
configured. An event is applied once per `eventId`; events that do not fit the current status are
recorded and ignored. 409 asks the sender to repeat a batch that names a message not recorded yet.
A vendor's own payload format needs an adapter or relay that translates into this format.

## Dashboard metrics

`GET …/summary` takes the history filters (`from`, `to`, `eventType`, `channel`, `status`,
`provider`, `recipient`). Without dates it covers the last 30 days; at most 366 days. It returns
`range`, `totals` (`total`, `smsSent`, `whatsappSent`, `delivered`, `failed`, `pending`,
`successRate`, `failureRate`, `needsReview`), `byChannel`, `byStatus` and `daily`. Rates are
percentages of the messages that are no longer queued, `null` when there are none. `delivered`
counts `DELIVERED` and `READ`; `failed` counts `FAILED`, `EXPIRED` and `REJECTED`; `needsReview`
counts failed messages that can still be retried manually.

## Student preferences and history

`GET /student/notification-preferences` returns `{ preferences: { sms, whatsapp, email,
promotional }, mandatory: [{ code, label, description }], unavailableChannels, updatedAt }`.
`PUT` takes the four booleans. Defaults: SMS, WhatsApp and email on, promotional off. Mandatory
events are not switches: they are sent whatever is saved, enforced where messages are queued.
The email switch also applies to templated emails, except registration and payment emails.

`GET /student/notification-history?channel=&from=&to=` lists the student's own SMS, WhatsApp and
email notifications: `id`, `eventType`, `eventLabel`, `channel`, masked `recipient`, `status`,
`description`, `sentAt`, `createdAt`. Nothing about providers, failures or references.

**To confirm:** the default preferences, and that registration and payment emails ignore the
email switch.
