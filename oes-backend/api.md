# OES Student Portal API: Frontend Integration Guide

Student Dashboard (R18), Student Profile (R8, R9) and Student Notifications.

| Item              | Detail                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| Audience          | Frontend developers integrating the student portal                                                            |
| Backend           | oes-backend (Node.js, Express, PostgreSQL)                                                                    |
| API base path     | `/api/v1` (the frontend `VITE_API_BASE_URL` already ends with `/api/v1`)                                      |
| Contracts matched | `oes-frontend/docs/api-contracts/` (`student-dashboard.md`, `student-profile.md`, `student-notifications.md`) |
| Backend reference | `docs/student-portal-api.md`                                                                                  |
| Date              | 3 December 2026                                                                                               |

**Status:** implemented and covered by unit and HTTP tests. The PostgreSQL integration tests are written but have not been run yet, so confirm each endpoint against a migrated database before release.

## 1. Endpoint overview

| Method | URL (after `/api/v1`)                 | Permission               | Purpose                                       |
| ------ | ------------------------------------- | ------------------------ | --------------------------------------------- |
| GET    | `/student/dashboard`                  | `student-dashboard:view` | R18: all dashboard widgets in one call        |
| GET    | `/student/profile`                    | `students:read`          | R8: own profile                               |
| PUT    | `/student/profile`                    | `student-profile:update` | R9: update editable fields                    |
| GET    | `/student/profile/photo`              | `students:read`          | Image file that profile `photo.url` points to |
| GET    | `/student/notifications`              | `notifications:read`     | List notifications (page, filters)            |
| GET    | `/student/notifications/unread-count` | `notifications:read`     | Unread count for the bell                     |
| PUT    | `/student/notifications/{id}/read`    | `notifications:update`   | Mark one notification read                    |
| PUT    | `/student/notifications/read-all`     | `notifications:update`   | Mark all notifications read                   |





Password change uses the existing R5 endpoint, `PUT /auth/change-password`. It is summarised in section 6 and was not changed.

### Common rules for every endpoint

- **Authentication.** The session is an HttpOnly cookie named `oes_session`, set by `POST /auth/login`. Send requests with credentials (axios `withCredentials: true`). The frontend never sees or stores a token.
- **Role.** The caller must have the STUDENT role. School Admin, Portal Admin and Organization Admin receive 403 on all of these endpoints.
- **No student id.** The student is always the signed-in user. Never send a student id, user id or school id to choose whose data is returned; the profile update rejects them with 400, and by-id URLs do not exist (404).
- **Origin check.** State-changing requests (PUT) must come from an allowed browser origin (the `Origin` header, sent automatically by browsers). Otherwise 403 `ORIGIN_NOT_ALLOWED`.
- **Caching.** Responses are `Cache-Control: private, no-store`. Do not cache them in shared layers.
- **Content type.** PUT bodies are `application/json`. Dates are ISO 8601 UTC strings (`2026-12-15T04:30:00.000Z`) except `dateOfBirth` (`YYYY-MM-DD`).
- **Money.** Amounts are whole minor units (`amountMinor` 49900 with currency INR means 499.00).

### Response envelope

Success: the payload is under `data`. Lists add `meta.pagination`.

```json
{ "data": { } }

{ "data": [ ],
  "meta": { "pagination": { "page": 1, "pageSize": 20, "totalItems": 41, "totalPages": 3 } } }
```

Errors always use this shape. Branch on `error.code`, never on `message`:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "The request failed validation.",
    "correlationId": "d9b1...",
    "details": [{ "field": "body.email", "issue": "Invalid email address" }]
  }
}
```

| `error.code`             | HTTP | When it happens                                                                                |
| ------------------------ | ---- | ---------------------------------------------------------------------------------------------- |
| `VALIDATION_FAILED`      | 400  | A body or query field is invalid. `details[].field` is `body.<name>` or `query.<name>`.        |
| `UNAUTHENTICATED`        | 401  | No valid session (missing, expired or revoked). Run the existing session-expired flow.         |
| `FORBIDDEN`              | 403  | Not a student, or the account has no student profile.                                          |
| `ORIGIN_NOT_ALLOWED`     | 403  | PUT sent from a disallowed origin.                                                             |
| `NOT_FOUND`              | 404  | Unknown notification id (or one that belongs to another student), no photo set, unknown route. |
| `CONFLICT`               | 409  | Email or mobile is already used by another account.                                            |
| `PAYLOAD_TOO_LARGE`      | 413  | Request body larger than 1 MiB.                                                                |
| `UNSUPPORTED_MEDIA_TYPE` | 415  | PUT body is not `application/json`.                                                            |
| `RATE_LIMITED`           | 429  | Too many requests.                                                                             |
| `INTERNAL_ERROR`         | 500  | Unexpected server failure. Show a generic message and offer retry.                             |

---

## 2. Student Dashboard (R18)

### 2.1 `GET /student/dashboard`

| Item          | Value                                                                           |
| ------------- | ------------------------------------------------------------------------------- |
| Method        | GET                                                                             |
| URL           | `/api/v1/student/dashboard`                                                     |
| Purpose       | Everything the dashboard shows, in a single response. Make no per-widget calls. |
| Authorization | Signed-in STUDENT with permission `student-dashboard:view`                      |

**Request:** no path parameters, query parameters or body.

**Response 200: fields.** Every section is always present. When data does not exist yet the section is `null` (objects) or `[]` (lists); render the empty state for that widget only.

| Field                             | Type            | Meaning                                                                                                      |
| --------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------ |
| `registration.status`             | string          | Account status: PENDING_PAYMENT, ACTIVE, SUSPENDED or DISABLED.                                              |
| `payment.status`                  | enum            | NOT_APPLICABLE, PENDING, PROCESSING, PAID, FAILED or REFUNDED (registration fee).                            |
| `payment.amountDue`               | object \| null  | `{ amountMinor: int, currency: string }`. Only while the fee is payable.                                     |
| `payment.canPay`                  | boolean         | Backend decision. Show Pay Now only when true and status is PENDING or FAILED.                               |
| `level.current`                   | object \| null  | `{ id: uuid, name: string }` current exam level.                                                             |
| `level.qualification`             | object \| null  | `{ status: QUALIFIED \| NOT_QUALIFIED \| PENDING, updatedAt: ISO \| null }`. Never calculate this in the UI. |
| `upcomingExam`                    | object \| null  | Next exam for the student (fields below). `null` when none is scheduled.                                     |
| `upcomingExam.id`, `title`        | uuid, string    | Exam id and name.                                                                                            |
| `upcomingExam.levelName`          | string \| null  | Level of the exam.                                                                                           |
| `upcomingExam.startsAt`, `endsAt` | ISO string      | Authoritative schedule (UTC).                                                                                |
| `upcomingExam.durationMinutes`    | int \| null     | Exam length.                                                                                                 |
| `upcomingExam.timeZone`           | string \| null  | Zone to display times in (for example Asia/Kolkata).                                                         |
| `upcomingExam.windowStatus`       | enum            | NOT_OPEN, OPEN or CLOSED, from the server clock.                                                             |
| `upcomingExam.startsInSeconds`    | int \| null     | Seconds until the window opens; set only when NOT_OPEN. Drive the countdown from this, not the device clock. |
| `upcomingExam.endsInSeconds`      | int \| null     | Seconds until the window closes; set only when OPEN.                                                         |
| `upcomingExam.canStart`           | boolean         | true only when the window is OPEN and the student is eligible. Show Start Exam only then.                    |
| `upcomingExam.registrationStatus` | enum \| null    | The student's own registration for this exam: PENDING_PAYMENT, CONFIRMED or CANCELLED; null = not enrolled.  |
| `practice.usedToday`              | int             | Practice tests completed today (organization time zone).                                                     |
| `practice.dailyLimit`             | int             | Configured daily limit (setting `practice.daily-limit`, default 10). Never hardcode.                         |
| `practice.remainingToday`         | int             | dailyLimit minus usedToday, never below 0.                                                                   |
| `latestResult`                    | object \| null  | The more recent of the latest published exam result and the latest completed practice test.                  |
| `latestResult.id`, `title`        | uuid, string    | Result id and exam or practice title.                                                                        |
| `latestResult.kind`               | enum            | EXAM or PRACTICE.                                                                                            |
| `latestResult.percentage`         | number \| null  | 0 to 100.                                                                                                    |
| `latestResult.outcome`            | enum \| null    | PASS, FAIL or DISQUALIFIED; null for practice tests.                                                         |
| `latestResult.status`             | enum            | PROVISIONAL or PUBLISHED (currently always PUBLISHED).                                                       |
| `latestResult.completedAt`        | ISO string      | When the result was published or the practice finished.                                                      |
| `leaderboard`                     | object \| null  | `{ rank: int, totalParticipants: int, scopeLabel: string \| null }`. null when no rank is stored.            |
| `studyMaterials[]`                | array (max 10)  | Already ranked by the backend.                                                                               |
| `studyMaterials[].id`, `title`    | uuid, string    | Material id and title.                                                                                       |
| `studyMaterials[].description`    | string \| null  | Short description.                                                                                           |
| `studyMaterials[].category`       | string \| null  | Category or level name.                                                                                      |
| `studyMaterials[].materialType`   | string \| null  | PDF, DOCUMENT, VIDEO, IMAGE or LINK.                                                                         |
| `studyMaterials[].url`            | string \| null  | https link to open. null for stored files (no download endpoint yet): show the item without an Open action.  |
| `notifications[]`                 | array (max 10)  | Unread first, then newest. Only this student, never admin-audience items.                                    |
| `notifications[].id`, `title`     | uuid, string    | Item id and title.                                                                                           |
| `notifications[].kind`            | enum            | NOTIFICATION or ANNOUNCEMENT.                                                                                |
| `notifications[].message`         | string \| null  | Body text.                                                                                                   |
| `notifications[].createdAt`       | ISO string      | Creation or publication time.                                                                                |
| `notifications[].read`            | boolean \| null | null for announcements (no read tracking).                                                                   |

**Response 200: example**

```json
{
  "data": {
    "registration": { "status": "ACTIVE" },
    "payment": { "status": "PAID", "amountDue": null, "canPay": false },
    "level": {
      "current": { "id": "6f1c0a52-3b7e-4c1a-9e55-0d3f2a8b7c11", "name": "Level 2" },
      "qualification": { "status": "PENDING", "updatedAt": null }
    },
    "upcomingExam": {
      "id": "0b9a7d34-1c52-4e8f-8a21-5d6c4b3e9f10",
      "title": "Winter Olympiad",
      "levelName": "Level 2",
      "startsAt": "2026-12-15T04:30:00.000Z",
      "endsAt": "2026-12-15T06:30:00.000Z",
      "durationMinutes": 90,
      "timeZone": "Asia/Kolkata",
      "windowStatus": "NOT_OPEN",
      "startsInSeconds": 266400,
      "endsInSeconds": null,
      "canStart": false,
      "registrationStatus": "PENDING_PAYMENT"
    },
    "practice": { "usedToday": 3, "dailyLimit": 10, "remainingToday": 7 },
    "latestResult": {
      "id": "c2a4e6f8-1b3d-4f5a-8c7e-9a0b1c2d3e4f",
      "title": "Practice Set 4",
      "kind": "PRACTICE",
      "percentage": 82.5,
      "outcome": null,
      "status": "PUBLISHED",
      "completedAt": "2026-12-01T10:00:00.000Z"
    },
    "leaderboard": { "rank": 12, "totalParticipants": 340, "scopeLabel": "Winter Olympiad" },
    "studyMaterials": [
      {
        "id": "a1b2c3d4-0000-4000-8000-000000000001",
        "title": "Fractions made easy",
        "description": "Short video lesson",
        "category": "Mathematics",
        "materialType": "VIDEO",
        "url": "https://example.com/fractions"
      }
    ],
    "notifications": [
      {
        "id": "e5f6a7b8-0000-4000-8000-000000000002",
        "kind": "ANNOUNCEMENT",
        "title": "Exam timetable published",
        "message": "See the calendar for your level.",
        "createdAt": "2026-12-02T09:00:00.000Z",
        "read": null
      }
    ]
  }
}
```

**Errors**

| HTTP | `error.code`      | Frontend handling                                                  |
| ---- | ----------------- | ------------------------------------------------------------------ |
| 401  | `UNAUTHENTICATED` | Session expired: go through the existing login redirect.           |
| 403  | `FORBIDDEN`       | Not a student (or no student profile). Show the unauthorized page. |
| 500  | `INTERNAL_ERROR`  | Show the error state with a Retry button.                          |

**Rules the UI must follow**

- **Pay Now:** render only when `payment.canPay` is true and `payment.status` is PENDING or FAILED. A redirect back from the payment page is not proof of payment; refetch the dashboard.
- **Start Exam:** render only when `upcomingExam.windowStatus` is OPEN and `canStart` is true. The exam-start endpoint (a later ticket) re-checks everything on the server.
- **Countdown:** start from `startsInSeconds` or `endsInSeconds`. When it reaches zero, refetch the dashboard and let the server decide the new `windowStatus`.
- Refetch after payment completion, exam submission, or when the window regains focus.

---

## 3. Student Profile (R8, R9)

### 3.1 `GET /student/profile` (R8)

| Item          | Value                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------ |
| Method        | GET                                                                                        |
| URL           | `/api/v1/student/profile`                                                                  |
| Purpose       | The signed-in student's own profile, with locked (read-only) and editable parts separated. |
| Authorization | Signed-in STUDENT with permission `students:read` (own data only)                          |

**Request:** no path parameters, query parameters or body.

**Response 200: fields**

| Field                                    | Type           | Meaning                                                                                                                                                                                                                   |
| ---------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                     | uuid           | The student's user id (for display or keys only; never send it back).                                                                                                                                                     |
| `photo`                                  | object \| null | null until a photo is set.                                                                                                                                                                                                |
| `photo.url`                              | string         | In-app path, for example `/api/v1/student/profile/photo?v=1764756000000`. Use it directly as the img src (the cookie is sent automatically). The `v` value changes whenever the photo changes, so the browser reloads it. |
| `photo.updatedAt`                        | ISO string     | When the photo was last changed.                                                                                                                                                                                          |
| `personal.name`                          | string         | LOCKED. Read-only.                                                                                                                                                                                                        |
| `personal.dateOfBirth`                   | string         | LOCKED. `YYYY-MM-DD`.                                                                                                                                                                                                     |
| `personal.grade`                         | object         | LOCKED. `{ value: int, label: "Grade 6" }`.                                                                                                                                                                               |
| `personal.gender`                        | string         | LOCKED. Display label, for example Female.                                                                                                                                                                                |
| `personal.school`                        | object         | LOCKED. `{ name: string, listed: boolean }`; `listed` is false when the student typed a school that is not in the list.                                                                                                   |
| `contact.email`                          | string         | EDITABLE.                                                                                                                                                                                                                 |
| `contact.mobile`                         | string         | EDITABLE. Digits with an optional leading `+`.                                                                                                                                                                            |
| `contact.emailVerified`                  | boolean        | false after the email was changed.                                                                                                                                                                                        |
| `contact.mobileVerified`                 | boolean        | false after the mobile was changed.                                                                                                                                                                                       |
| `contact.parentGuardianName`             | string         | EDITABLE.                                                                                                                                                                                                                 |
| `address`                                | string         | EDITABLE.                                                                                                                                                                                                                 |
| `policy.photo.maxBytes`                  | int            | 512000. Check the file size before upload.                                                                                                                                                                                |
| `policy.photo.allowedTypes`              | string[]       | image/jpeg, image/png, image/webp.                                                                                                                                                                                        |
| `policy.password.minLength`, `maxLength` | int            | 12 and 128. For the change-password form.                                                                                                                                                                                 |

The response never contains the password hash, tokens, session data or internal ids other than `id`.

**Response 200: example**

```json
{
  "data": {
    "id": "8d2e4f60-7a1b-4c3d-9e5f-1a2b3c4d5e6f",
    "photo": {
      "url": "/api/v1/student/profile/photo?v=1764756000000",
      "updatedAt": "2026-12-03T10:00:00.000Z"
    },
    "personal": {
      "name": "Kavya Rao",
      "dateOfBirth": "2014-03-10",
      "grade": { "value": 6, "label": "Grade 6" },
      "gender": "Female",
      "school": { "name": "Demo Public School", "listed": true }
    },
    "contact": {
      "email": "kavya@example.com",
      "mobile": "+919111122222",
      "emailVerified": true,
      "mobileVerified": true,
      "parentGuardianName": "Ravi Rao"
    },
    "address": "3 Park Lane, Pune",
    "policy": {
      "photo": { "maxBytes": 512000, "allowedTypes": ["image/jpeg", "image/png", "image/webp"] },
      "password": { "minLength": 12, "maxLength": 128 }
    }
  }
}
```

**Errors**

| HTTP | `error.code`      | Frontend handling                                            |
| ---- | ----------------- | ------------------------------------------------------------ |
| 401  | `UNAUTHENTICATED` | Session expired flow.                                        |
| 403  | `FORBIDDEN`       | Not a student, or no student profile exists for the account. |

### 3.2 `PUT /student/profile` (R9)

| Item          | Value                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------- |
| Method        | PUT                                                                                                         |
| URL           | `/api/v1/student/profile`                                                                                   |
| Purpose       | Partial update of the editable fields. Send only the fields that changed. Returns the full updated profile. |
| Authorization | Signed-in STUDENT with permission `student-profile:update`                                                  |

**Request body (`application/json`).** All fields are optional, but at least one must be present. Unknown or locked fields are rejected, never ignored.

| Field                | Type   | Rules                                                                                                                                                                                          |
| -------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `email`              | string | Valid email, at most 254 characters. Stored in lower case. Must not be used by another account (409). A changed email becomes unverified.                                                      |
| `mobile`             | string | Up to 20 characters as typed; 7 to 15 digits, optional leading `+`. Spaces, dots, brackets and dashes are removed before saving. Must be unique (409). A changed mobile becomes unverified.    |
| `parentGuardianName` | string | 2 to 100 characters.                                                                                                                                                                           |
| `address`            | string | 1 to 500 characters, trimmed.                                                                                                                                                                  |
| `photo`              | object | `{ contentType, data }`, see the next two rows.                                                                                                                                                |
| `photo.contentType`  | string | `image/jpeg`, `image/png` or `image/webp`.                                                                                                                                                     |
| `photo.data`         | string | Base64 of the file bytes only (no `data:image/png;base64,` prefix). The file must be 128 to 512000 bytes, a real JPEG, PNG or WebP (checked by content, not by name), and match `contentType`. |

**Locked fields.** `name`, `dateOfBirth`, `grade`, `school`, `schoolId`, `gender`, `category`, `studentId`, `userId` and `id` return 400 `VALIDATION_FAILED` with `details[].field = body.<name>`. Corrections to these go through the School Admin or Portal Admin; there is no change-request API.

**Body size.** The JSON body limit is 1 MiB. A 512000-byte photo is about 683 KB in base64, so it fits. Send the photo on its own, without other fields.

**Request example: contact and address**

```http
PUT /api/v1/student/profile
Content-Type: application/json

{
  "email": "new@example.com",
  "mobile": "+91 91111-22222",
  "parentGuardianName": "Ravi Rao",
  "address": "9 Lake Road, Pune"
}
```

**Request example: photo**

```http
PUT /api/v1/student/profile
Content-Type: application/json

{
  "photo": {
    "contentType": "image/png",
    "data": "iVBORw0KGgoAAAANSUhEUgAA... (base64 of the file)"
  }
}
```

**Example: reading a File in the browser and sending it**

```ts
const bytes = new Uint8Array(await file.arrayBuffer());
let binary = '';
for (const byte of bytes) binary += String.fromCharCode(byte);
await http.put('/student/profile', {
  photo: { contentType: file.type, data: btoa(binary) },
});
```

**Response 200:** the complete updated profile, in the same shape as `GET /student/profile` (section 3.1). Replace your cached copy with it. If one field fails, nothing is saved (the update is all or nothing).

**Errors**

| HTTP | `error.code`             | Details and handling                                                                                                                                                                                                                                                                                  |
| ---- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_FAILED`      | `details[].field` is `body.email`, `body.mobile`, `body.parentGuardianName`, `body.address` or `body.photo`, or a locked key such as `body.grade`. Show each message next to its field. Photo problems: not base64, too small, too large, not JPEG/PNG/WebP, or content does not match `contentType`. |
| 401  | `UNAUTHENTICATED`        | Session expired flow.                                                                                                                                                                                                                                                                                 |
| 403  | `FORBIDDEN`              | Not a student, or no profile for the account.                                                                                                                                                                                                                                                         |
| 409  | `CONFLICT`               | `details[].field` is `body.email` or `body.mobile`: another account already uses it.                                                                                                                                                                                                                  |
| 413  | `PAYLOAD_TOO_LARGE`      | Body over 1 MiB. Choose a smaller photo.                                                                                                                                                                                                                                                              |
| 415  | `UNSUPPORTED_MEDIA_TYPE` | Body was not sent as `application/json`.                                                                                                                                                                                                                                                              |

### 3.3 `GET /student/profile/photo`

| Item          | Value                                                                                                                                              |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Method        | GET                                                                                                                                                |
| URL           | `/api/v1/student/profile/photo`                                                                                                                    |
| Purpose       | Returns the image file that `photo.url` refers to. Download only; photos are uploaded through `PUT /student/profile`. Only the owner can fetch it. |
| Authorization | Signed-in STUDENT with permission `students:read` (own photo only)                                                                                 |

**Request:** no parameters (the `v` query parameter is only a cache-buster and is ignored).

**Response 200:** the raw image bytes with `Content-Type` image/jpeg, image/png or image/webp, `Content-Disposition: inline` and `Cache-Control: private, max-age=300`. Use it in an img tag: `<img src={profile.photo.url} />`.

| HTTP | `error.code`      | When                             |
| ---- | ----------------- | -------------------------------- |
| 401  | `UNAUTHENTICATED` | No session.                      |
| 404  | `NOT_FOUND`       | The student has not set a photo. |

---

## 4. Student Notifications

Categories used everywhere: `PAYMENT`, `EXAM_SCHEDULE`, `RESULT`, `STUDY_MATERIAL`, `REATTEMPT_REMINDER`.

### 4.1 `GET /student/notifications`

| Item          | Value                                                                  |
| ------------- | ---------------------------------------------------------------------- |
| Method        | GET                                                                    |
| URL           | `/api/v1/student/notifications`                                        |
| Purpose       | Paginated notification history of the signed-in student, newest first. |
| Authorization | Signed-in STUDENT with permission `notifications:read`                 |

**Query parameters (all optional)**

| Parameter    | Type    | Default | Rules                                                                                          |
| ------------ | ------- | ------- | ---------------------------------------------------------------------------------------------- |
| `page`       | integer | 1       | 1 or more (1-based).                                                                           |
| `limit`      | integer | 20      | 1 to 50. Becomes `meta.pagination.pageSize`.                                                   |
| `category`   | enum    | all     | PAYMENT, EXAM_SCHEDULE, RESULT, STUDY_MATERIAL or REATTEMPT_REMINDER. Omit for all categories. |
| `unreadOnly` | string  | false   | The text `true` or `false`. `true` returns unread notifications only.                          |

Any other value returns 400 `VALIDATION_FAILED` with `details[].field = query.<name>`.

Example: `GET /api/v1/student/notifications?page=1&limit=20&category=PAYMENT&unreadOnly=true`

**Response 200: fields**

| Field                        | Type           | Meaning                                                                                                                          |
| ---------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `data[].id`                  | uuid           | Notification id.                                                                                                                 |
| `data[].title`               | string         | Title.                                                                                                                           |
| `data[].message`             | string         | Message text.                                                                                                                    |
| `data[].category`            | enum           | One of the five categories.                                                                                                      |
| `data[].read`                | boolean        | true when already read.                                                                                                          |
| `data[].createdAt`           | ISO string     | Creation time (UTC).                                                                                                             |
| `data[].link`                | string \| null | In-app path such as `/app/student/profile`, or null. Never an external URL. Offer "Open" only when it matches an existing route. |
| `meta.pagination.page`       | int            | Current page.                                                                                                                    |
| `meta.pagination.pageSize`   | int            | The limit used.                                                                                                                  |
| `meta.pagination.totalItems` | int            | Items matching the filters.                                                                                                      |
| `meta.pagination.totalPages` | int            | 0 when there are no items.                                                                                                       |

**Response 200: example**

```json
{
  "data": [
    {
      "id": "3f8a9b2c-4d5e-4f60-8a7b-1c2d3e4f5a6b",
      "title": "Registration fee received",
      "message": "Your payment of Rs 499 was received.",
      "category": "PAYMENT",
      "read": false,
      "createdAt": "2026-12-03T09:00:00.000Z",
      "link": "/app/student"
    }
  ],
  "meta": { "pagination": { "page": 1, "pageSize": 20, "totalItems": 41, "totalPages": 3 } }
}
```

Order is `created_at` descending, then `id` descending, so pages never overlap. Keep the selected `category` and `unreadOnly` values when moving between pages, and remove duplicates by `id` if you append pages.

| HTTP | `error.code`        | When                                         |
| ---- | ------------------- | -------------------------------------------- |
| 400  | `VALIDATION_FAILED` | Invalid page, limit, category or unreadOnly. |
| 401  | `UNAUTHENTICATED`   | No session.                                  |
| 403  | `FORBIDDEN`         | Not a student.                               |

### 4.2 `GET /student/notifications/unread-count`

| Item          | Value                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------- |
| Method        | GET                                                                                               |
| URL           | `/api/v1/student/notifications/unread-count`                                                      |
| Purpose       | Unread count for the bell icon. Call on load, every 60 seconds and when the window regains focus. |
| Authorization | Signed-in STUDENT with permission `notifications:read`                                            |

**Request:** no parameters.

**Response 200**

```json
{ "data": { "unreadCount": 3 } }
```

`unreadCount` is an integer, 0 or more. Errors: 401, 403.

### 4.3 `PUT /student/notifications/{id}/read`

| Item          | Value                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Method        | PUT                                                                                                                      |
| URL           | `/api/v1/student/notifications/{id}/read`                                                                                |
| Purpose       | Marks one notification as read. Idempotent: marking an already-read notification succeeds again and never double-counts. |
| Authorization | Signed-in STUDENT with permission `notifications:update`                                                                 |

| Part      | Type | Rules                                                                                                                     |
| --------- | ---- | ------------------------------------------------------------------------------------------------------------------------- |
| Path `id` | uuid | The notification id from the list. A malformed id is 400; an id that does not exist or belongs to another student is 404. |
| Body      | none | Send no body.                                                                                                             |

**Response 200**

```json
{ "data": { "id": "3f8a9b2c-4d5e-4f60-8a7b-1c2d3e4f5a6b", "read": true, "unreadCount": 2 } }
```

Take the new count from `unreadCount` in the response; do not decrement locally. Errors: 400 (bad id), 401, 403, 404 `NOT_FOUND`.

### 4.4 `PUT /student/notifications/read-all`

| Item          | Value                                                             |
| ------------- | ----------------------------------------------------------------- |
| Method        | PUT                                                               |
| URL           | `/api/v1/student/notifications/read-all`                          |
| Purpose       | Marks every unread notification of the signed-in student as read. |
| Authorization | Signed-in STUDENT with permission `notifications:update`          |

**Request:** no parameters and no body.

**Response 200**

```json
{ "data": { "updated": 3, "unreadCount": 0 } }
```

`updated` is how many notifications changed (0 when none were unread). Disable the button while the request runs to avoid duplicate calls. Errors: 401, 403.

---

## 5. Authorization reference

| Permission               | Granted to                            | Used by                                              |
| ------------------------ | ------------------------------------- | ---------------------------------------------------- |
| `student-dashboard:view` | STUDENT                               | `GET /student/dashboard`                             |
| `students:read`          | All roles (own data only for STUDENT) | `GET /student/profile`, `GET /student/profile/photo` |
| `student-profile:update` | STUDENT                               | `PUT /student/profile`                               |
| `notifications:read`     | STUDENT                               | `GET /student/notifications`, `GET .../unread-count` |
| `notifications:update`   | STUDENT                               | `PUT .../{id}/read`, `PUT .../read-all`              |

The session response from `GET /auth/me` already lists the signed-in user's permissions. Hide menu items the user lacks, but the backend checks every call regardless. Every endpoint above also requires the STUDENT role, so an admin holding a matching permission is still refused (403).

## 6. Related existing endpoint: change password (R5)

Used by the password section of the profile page. This endpoint already existed and was not changed.

| Item          | Value                                                                                         |
| ------------- | --------------------------------------------------------------------------------------------- |
| Method        | PUT                                                                                           |
| URL           | `/api/v1/auth/change-password`                                                                |
| Purpose       | Change the signed-in user's password. This session stays signed in; other sessions are ended. |
| Authorization | Any signed-in user                                                                            |

| Body field        | Type   | Rules                                                                                                                     |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| `currentPassword` | string | Required.                                                                                                                 |
| `newPassword`     | string | 12 to 128 characters; not a repeated character, a common password, or built from the account's email, mobile or username. |
| `confirmPassword` | string | Must equal `newPassword`.                                                                                                 |

```text
Request:  { "currentPassword": "...", "newPassword": "...", "confirmPassword": "..." }
Response: { "data": { "status": "PASSWORD_CHANGED", "otherSessionsRevoked": 1 } }
```

Errors: 400 `CURRENT_PASSWORD_INCORRECT` (`details[].field` `body.currentPassword`), 400 `VALIDATION_FAILED` for policy or mismatch failures, 401, 429 `RATE_LIMITED`. Never log or display password values.

## 7. Integration notes and known limits

- Changing email or mobile marks it unverified, but no verification code is sent yet (the OTP flow only runs before login). Show the verified state from the response and tell the student they may need to verify again.
- Study materials that are stored files have `url` null: no download endpoint exists yet. Only https links can be opened.
- Notifications and announcements appear only after backend events create them. The payment, result and exam-scheduling modules will do that later through `NotificationPublisher`; until then lists can be empty.
- The dashboard links for Pay Now, Start Exam, results, practice and study materials point to screens built under other tickets.
- Leaderboard rank is the rank stored on the latest published exam result; the dashboard does not compute it.
- Performance (target under 2 seconds for the dashboard) has not been measured yet; the method is in `docs/student-portal-api.md`.
- Open decisions still to confirm: editable parent/guardian name, email and mobile re-verification, and the leaderboard scope.
