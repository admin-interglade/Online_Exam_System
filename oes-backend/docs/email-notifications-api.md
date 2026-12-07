# Email templates and email notifications API

Backend modules `src/modules/email-templates` and `src/modules/email-notifications`
(migration `202612070001`). A Portal Admin writes and activates email templates; business modules
queue templated emails; a background job sends them; administrators read the delivery history and
students read their own. Frontend: `features/email-templates/` (`/app/email-templates`) and
`features/email-notifications/` (`/app/email-notifications`, `/app/student/email-history`).

The requirement listed these paths under `/api/admin/...` and `/api/student/...`. They are served
under the API version prefix, like every other endpoint: `/api/v1/admin/...`. Responses use the
standard envelope (`{ data, meta? }`), `page` / `pageSize` pagination and UUID ids, not the
illustrative JSON of the requirement. Rules marked **To confirm** await business sign-off.

No business event queues an email yet: results, payments and exam scheduling have no modules.
They call `EmailNotificationQueue.enqueue(...)` when they are built. Password reset, verification
code and invitation emails are not templates; they stay fixed in code.

## Endpoints

| Operation                   | Method and path                                              | Who                         |
| --------------------------- | ------------------------------------------------------------ | --------------------------- |
| Form options                | `GET /api/v1/admin/email-templates/options`                  | Portal Admin                |
| List templates              | `GET /api/v1/admin/email-templates`                          | Portal Admin                |
| Create template             | `POST /api/v1/admin/email-templates`                         | Portal Admin                |
| Template details            | `GET /api/v1/admin/email-templates/:templateId`              | Portal Admin                |
| Update template             | `PUT /api/v1/admin/email-templates/:templateId`              | Portal Admin                |
| Activate / deactivate       | `PATCH /api/v1/admin/email-templates/:templateId/status`     | Portal Admin                |
| Version history             | `GET /api/v1/admin/email-templates/:templateId/versions`     | Portal Admin                |
| One version                 | `GET …/:templateId/versions/:version`                        | Portal Admin                |
| Preview a saved template    | `POST /api/v1/admin/email-templates/:templateId/preview`     | Portal Admin                |
| Preview unsaved content     | `POST /api/v1/admin/email-templates/preview`                 | Portal Admin                |
| Send test email             | `POST /api/v1/admin/email-templates/:templateId/test`        | Portal Admin                |
| History filter options      | `GET /api/v1/admin/email-notifications/options`              | Organization / Portal Admin |
| Admin email history         | `GET /api/v1/admin/email-notifications`                      | Organization / Portal Admin |
| Email notification details  | `GET /api/v1/admin/email-notifications/:emailNotificationId` | Organization / Portal Admin |
| Student email history       | `GET /api/v1/student/email-history`                          | Student                     |
| Provider delivery callbacks | `POST /api/v1/webhooks/email/delivery-events`                | Email provider (signed)     |

`options`, template details, the two version endpoints, the unsaved-content preview and the
webhook were not in the requirement's list. The screens and the delivery statuses need them.

## Access

| Permission                 | Granted to                       | Used by                                       |
| -------------------------- | -------------------------------- | --------------------------------------------- |
| `email-templates:read`     | Portal Admin                     | options, list, details, versions, preview     |
| `email-templates:manage`   | Portal Admin                     | create, update, status, unsaved preview, test |
| `email-notifications:read` | Organization Admin, Portal Admin | admin history and details                     |
| `email-history:read`       | Student                          | own history                                   |

Routes also check the role. The organization always comes from the session; a template or
notification of another organization answers 404. School-scoped sessions get 403.

**To confirm:** template management is Portal Admin only, as the requirement says, so an
Organization Admin cannot manage templates. The notification history is open to both central
admin roles ("authorized administrators").

## Templates and versions

One template exists per organization, event type and language (409 `EMAIL_TEMPLATE_EXISTS` for a
second one). The event type and language never change. The content lives in numbered versions:

| Version status | Meaning                                                | Can be changed |
| -------------- | ------------------------------------------------------ | -------------- |
| `DRAFT`        | Work in progress; never used for a real email          | Yes, in place  |
| `ACTIVE`       | The version new emails are created with (at most one)  | No             |
| `INACTIVE`     | Finished or previously active, not used for new emails | No             |

- **Save** (`PUT`): when the latest version is a `DRAFT` it is changed in place. Otherwise the
  save creates the next version; the active version keeps sending until the new one is activated.
  A save may ask for `DRAFT` or `INACTIVE`, never `ACTIVE`. Saving unchanged content creates
  nothing. `baseVersion` (the latest version the editor loaded) answers 409 when someone else
  saved in between.
- **Activate** (`PATCH …/status` `{ "status": "ACTIVE", "version"? }`): activates the latest
  version, or the named one (this is how an earlier version is restored). The placeholder
  validation runs first; 422 `EMAIL_TEMPLATE_INVALID` carries one `details[].issue` per problem.
  The previously active version becomes `INACTIVE`.
- **Deactivate** (`{ "status": "INACTIVE" }`): the active version becomes `INACTIVE` and the event
  sends no emails until a version is activated again. 409 when nothing is active.
- Repeating a status change that already happened answers 200 and changes nothing.

A template's own `status` is `ACTIVE` while any version is active, otherwise the latest version's
status. `version` and `subject` describe the latest version; `activeVersion` is the one in use.

**Queued emails keep their version.** An email pins `template_version_id` when it is queued, and
ACTIVE or INACTIVE versions are never rewritten. Editing, activating or deactivating a template
changes only emails queued afterwards.

### Event types and placeholders

Defined in `email-templates.catalog.ts` and returned by `GET …/options`. Required placeholders
are marked \*.

| Event type                  | Placeholders                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `REGISTRATION_CONFIRMATION` | `studentName`\*, `schoolName`                                                                              |
| `PAYMENT_SUCCESS`           | `studentName`\*, `paymentAmount`\*, `transactionId`\*, `schoolName`                                        |
| `PAYMENT_FAILED`            | `studentName`\*, `paymentAmount`\*, `transactionId`, `schoolName`                                          |
| `EXAM_SCHEDULE`             | `studentName`\*, `examName`\*, `examDate`\*, `examLevel`, `schoolName`                                     |
| `EXAM_RESULT`               | `studentName`\*, `examName`\*, `resultUrl`\*, `examLevel`, `examDate`, `score`, `percentage`, `schoolName` |

Languages: `en`, `hi`. An email falls back to the `en` template when none is active in the
recipient's language. **To confirm:** the event list, which placeholders are required, and the
languages.

### Validation

Every template response carries `validation`:

```json
{
  "valid": false,
  "usedPlaceholders": ["studentName", "paymentAmount"],
  "unsupportedPlaceholders": ["paymentAmount"],
  "invalidPlaceholders": ["{{student name}}"],
  "missingRequiredPlaceholders": [{ "name": "resultUrl", "missingIn": ["htmlBody", "textBody"] }]
}
```

- `unsupportedPlaceholders`: well-formed names the event type does not supply.
- `invalidPlaceholders`: tokens that are not a plain name, or a note about an unclosed `{{`.
- `missingRequiredPlaceholders`: a required placeholder must appear in **both** bodies, because
  each body is read on its own (**To confirm**).

A draft with problems can be saved; it cannot be activated. Required fields and lengths
(name 150, subject 200, HTML 100,000, text 50,000 characters) are a 400 with field details. The
HTML body is refused (400 on `body.htmlBody`) when it contains script, iframe, object, embed,
form, base, meta or link tags, event-handler attributes, or `javascript:` / `vbscript:` / `data:`
addresses. That check is a guard, not a sanitizer: show HTML previews only in a sandboxed frame.

### Template engine

`{{placeholderName}}` substitution only: no expressions, conditions, loops or partials. Values
are HTML-escaped in the HTML body and written as they are in the subject and text body. The
subject is collapsed to one line. A value is never read as a template again. Preview, test email
and the delivery job all use this engine.

## Preview and test email

**Preview** renders the subject, HTML and text with the event's sample values, overridden by
`sampleData` (strings, numbers, booleans). `POST …/:templateId/preview` renders the latest
version, a named `version`, or unsaved edits sent as `content`. `POST …/preview` renders content
that has no template yet. A placeholder without a sample value appears as `[name]` and is listed
in `unresolvedPlaceholders`. Nothing is stored.

```json
{ "sampleData": { "studentName": "Test Student", "score": 85 } }
```

**Test email** (`POST …/:templateId/test` `{ recipientEmail, requestId, version?, sampleData? }`)
sends the rendered template to one address with `[TEST] ` in front of the subject and a notice at
the top of both bodies. It goes straight to the provider: no notification record is created and no
business event runs. `requestId` is a UUID per click; repeating it sends nothing and answers
`replayed: true`. The route is rate-limited per IP (`EMAIL_TEST_RATE_LIMIT_*`) and audited with
the recipient masked. A provider failure is a 502. **To confirm:** any recipient address is
accepted; restricting it to the organization's administrators is a possible tightening.

## Queue, retries and delivery status

```ts
await new EmailNotificationQueue().enqueue(trx, {
  organizationId,
  eventType: 'EXAM_RESULT',
  recipient: { userId, email, name },
  data: { studentName, examName, resultUrl, score },
  reference: { module: 'results', id: resultId },
  idempotencyKey: `result-published:${resultId}`,
});
```

`enqueue` picks the active version, checks that the required values are present, and writes a
`QUEUED` row in the caller's transaction. It answers `{ queued: false, reason:
'NO_ACTIVE_TEMPLATE' }` when the event has no active template. The same `idempotencyKey` in an
organization queues one email. `cancelQueued` cancels the waiting emails of one business record.

| Status       | Meaning                                                      |
| ------------ | ------------------------------------------------------------ |
| `QUEUED`     | Waiting to be sent, or waiting for a retry (`nextAttemptAt`) |
| `PROCESSING` | Claimed by the delivery job                                  |
| `SENT`       | Accepted by the email provider                               |
| `DELIVERED`  | The provider reported delivery                               |
| `BOUNCED`    | The provider reported a bounce (possibly after a delivery)   |
| `FAILED`     | Not sent after a permanent error or the last attempt         |
| `CANCELLED`  | Cancelled while still queued                                 |

The delivery job (`email-notification-delivery`, run by `server.ts` when `JOBS_ENABLED`) claims one
due email with `FOR UPDATE SKIP LOCKED`, renders it from its pinned version and sends it with one
idempotency key for all attempts. A temporary provider failure re-queues it after
`EMAIL_NOTIFICATIONS_RETRY_BASE_SECONDS`, doubling each time up to one hour; a permanent failure
or `EMAIL_NOTIFICATIONS_MAX_ATTEMPTS` ends in `FAILED`. A job that dies is claimed again after 5
minutes. Every attempt is a row in `email_delivery_attempts`; every status change is a row in
`email_notification_events`. Only the error kind and a fixed sentence are stored as the failure
reason, never the provider's own message.

### Delivery callbacks

`POST /api/v1/webhooks/email/delivery-events` is the only public route here. It needs
`EMAIL_WEBHOOK_SECRET` (503 while unset) and these headers: `X-OES-Timestamp` (Unix seconds,
within 5 minutes) and `X-OES-Signature` (hex HMAC-SHA256 of `<timestamp>.<raw body>`). A missing,
stale or wrong signature is a 401, checked before the body.

```json
{
  "provider": "mock",
  "events": [
    {
      "eventId": "evt_123",
      "type": "DELIVERED",
      "providerMessageId": "mock-email-7",
      "occurredAt": "2026-12-07T10:00:08Z",
      "reason": "optional, for BOUNCED and FAILED"
    }
  ]
}
```

Each event is applied once per `(provider, eventId)` and answers with counts (`applied`,
`duplicates`, `ignored`, `unknown`). `DELIVERED` applies to `SENT`; `BOUNCED` to `SENT` or
`DELIVERED`; `FAILED` to `SENT`. Anything else is recorded and ignored. An event for an unknown
message that is less than 5 minutes old answers 409, so the provider sends the batch again.

This body is this API's own format. Only the mock provider exists (`INTEGRATIONS_MODE=mock`), and
it never calls back, so emails stay `SENT` until a live provider is approved. Its adapter must
translate the vendor's callback into this format and sign it.

## Histories

**Admin list** query: `page`, `pageSize` (≤ 100), `sort` (`createdAt`, `sentAt`; default
`-createdAt`), `q` (reference, subject, recipient, template name), `eventType`, `recipient` (part
of the address), `status`, `from` / `to` (`YYYY-MM-DD`, creation day in `PUBLIC_SITE_TIME_ZONE`),
`referenceModule`, `referenceId`.

```json
{
  "data": [
    {
      "notificationId": "0193…",
      "reference": "EN-1001",
      "eventType": "EXAM_RESULT",
      "eventLabel": "Exam result",
      "recipientEmail": "student@example.com",
      "recipientName": "Test Student",
      "templateName": "Exam Result Notification",
      "templateVersion": 2,
      "subject": "Your exam result is available",
      "status": "DELIVERED",
      "provider": "mock",
      "retryCount": 0,
      "createdAt": "2026-11-03T10:00:00.000Z",
      "sentAt": "2026-11-03T10:00:05.000Z",
      "deliveredAt": "2026-11-03T10:00:08.000Z"
    }
  ],
  "meta": { "pagination": { "page": 1, "pageSize": 20, "totalItems": 1, "totalPages": 1 } }
}
```

**Details** add `recipientUserId`, `templateId`, `language`, `providerMessageId`,
`referenceModule`, `referenceId`, `queuedAt`, `bouncedAt`, `failedAt`, `cancelledAt`,
`attemptCount`, `nextAttemptAt`, `failure { code, reason }`, `attempts[]` and `statusHistory[]`
(both oldest first). The placeholder values of an email are never returned.

**To confirm:** administrators see the recipient's full email address (they can already see it
in student management, and the recipient filter needs it).

**Student history** (`GET /api/v1/student/email-history?page&pageSize`) returns only the
signed-in student's emails, with `id`, `eventType`, `eventLabel`, `subject`, `status`, `sentAt`
and `createdAt`. No parameter selects another student, and nothing about the provider, the
failure or the business record is returned.

## Audit

`email-templates.template.created`, `.updated`, `.activated`, `.deactivated`,
`email-templates.version.created`, `email-templates.test-email.sent` and
`email-notifications.notification.failed`.

## Not built

- Scheduled or bulk sends, attachments, and per-school templates.
- An admin action to retry or cancel one email from the history screen.
- A live email provider and its callback adapter.
- The webhook's duplicate protection is in the database; the test-email `requestId` uses the
  in-memory idempotency store, so it holds per instance.
