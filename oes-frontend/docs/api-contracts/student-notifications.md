# Student notifications — response contract (proposed by the frontend)

**Status:** proposed, pending backend confirmation. Endpoints and query parameters are the ones in
the ticket; the response shapes are the frontend's proposal. If they change, update
`src/services/notifications/notifications-service.ts` and `src/types/notifications.ts`.

All endpoints: authenticated **Student**, scoped to the session's student. No student id is ever
sent. Paths are under `/api/v1`. Suggested permission: add `notifications:read` (Student, scope
self) to the permission matrix; the frontend currently shows the bell to the Student role.

## `GET /student/notifications?page=1&limit=20&category=PAYMENT&unreadOnly=true`

- `page` (1-based) and `limit` (the frontend sends 20).
- `category` (optional): `PAYMENT` | `EXAM_SCHEDULE` | `RESULT` | `STUDY_MATERIAL` | `REATTEMPT_REMINDER`.
- `unreadOnly` (optional): `true` to return unread only.

```jsonc
{
  "data": [
    {
      "id": "uuid",
      "title": "Registration fee received",
      "message": "Your payment of ₹499 was received.", // or null
      "category": "PAYMENT",
      "read": false,
      "createdAt": "2026-12-03T09:00:00Z",
      "link": "/app/student", // in-app path for the related screen, or null
    },
  ],
  "meta": { "pagination": { "page": 1, "pageSize": 20, "totalItems": 41, "totalPages": 3 } },
}
```

- Order: the frontend shows items in the order returned (newest first is expected).
- Use a stable order (e.g. `created_at desc, id desc`) so pages do not overlap; the frontend also
  removes duplicates by `id`.
- **`link`:** return an **in-app path** (e.g. `/app/student/profile`), never an external URL. The
  frontend only offers "Open" when the path is same-app and matches an existing route; anything
  else is shown without a link.

## `GET /student/notifications/unread-count`

```json
{ "data": { "unreadCount": 3 } }
```

The bell polls this every 60 seconds and when the window regains focus.

## `PUT /student/notifications/{id}/read`

Idempotent: marking an already-read notification read is a success. Another student's id → 404.

```json
{ "data": { "id": "uuid", "read": true, "unreadCount": 2 } }
```

## `PUT /student/notifications/read-all`

```json
{ "data": { "updated": 3, "unreadCount": 0 } }
```

The frontend takes the unread count **only from responses** (never decrements locally), so it cannot
drift or double-count.

## Not in scope here

Creating notifications (payment, exam schedule, results, study material, re-attempt reminders) is a
backend responsibility triggered by those events.
