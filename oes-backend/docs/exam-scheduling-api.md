# Exam scheduling: events, slots, assignment, reschedule, cancel (Portal Admin, School Admin, Student)

Single source of truth for backend AND frontend. All routes are under `/api/v1`, use the standard
`{ data }` / `{ error }` / paginated envelopes (camelCase), the session cookie and the existing
error shape (`error.code`, `error.message`, `error.details[] = { field, issue }`). Ids are UUIDs,
instants are ISO-8601 strings **with offset**. A request that carries `expectedUpdatedAt` gets a
409 `CONFLICT` when it is stale (the screen reloads). R20 to R22 (`/admin/exams`) are unchanged.

## Decisions (confirm with the business)

1. **An "exam event" is a row of the existing `exams` table.** It already has the window
   (`starts_at`, `ends_at`), `registration_opens_at`, `registration_closes_at`, category, level and
   a status. Slots and the allocation mode are new. R21 may still create exams without a template;
   the event endpoints below require one.
2. **Status model.** Stored `status`: `DRAFT`, `PUBLISHED` (the event is *scheduled*: public
   calendar and student registration follow its dates), `CLOSED`, `CANCELLED` (new), `ARCHIVED`.
   `SCHEDULED` is legacy and never written. The API also returns a server-derived **`phase`**
   (the screen never derives it): `DRAFT`, `SCHEDULED` (registration not yet open),
   `REGISTRATION_OPEN`, `REGISTRATION_CLOSED` (deadline passed, exam not started),
   `IN_PROGRESS` (inside the window), `COMPLETED` (window ended, or `CLOSED`/`ARCHIVED`),
   `CANCELLED`. Headline labels for the ticket's list: Draft = `DRAFT`; Scheduled =
   `SCHEDULED`/`REGISTRATION_OPEN`/`REGISTRATION_CLOSED`; In Progress = `IN_PROGRESS`;
   Completed = `COMPLETED`; Cancelled = `CANCELLED`. `registrationState`: `NOT_YET_OPEN`,
   `OPEN`, `CLOSED`, `CANCELLED`, `UNAVAILABLE` (draft or archived).
3. **Template.** An event follows one **published ACTUAL template version** of its own category
   and level (`templateVersionId`, ADR 0020). Duration, total marks and pass marks of the exam row
   are copied from that version when the event is created or its template is changed (pass marks
   = `totalMarks × passing.overallPercentage / 100`, rounded to 2 decimals; null when the
   template has no overall percentage). The template can change only while the event is `DRAFT`.
4. **Deadline rules (checked on save, 400, `details[].field`):** `startsAt < endsAt`;
   `registrationClosesAt` is required and **not after `startsAt`**; `registrationOpensAt`
   (optional) is before `registrationClosesAt`; at schedule time `endsAt` must be in the future.
5. **Slots** are optional, lie **within** `[startsAt, endsAt]`, have `capacity` 1…100 000 and may
   overlap each other. The registered count of a slot is always counted on the server from
   registrations whose `status <> 'CANCELLED'` and `slot_id` = the slot. Booking locks the slot row
   and counts inside the transaction, so concurrent bookings can never exceed capacity.
6. **Allocation mode** `ADMIN_ASSIGNED` (administrators and schools assign) or `SELF_SELECT`
   (students pick). In `SELF_SELECT` admin/school assignment is refused (409
   `ALLOCATION_MODE_MISMATCH`) and in `ADMIN_ASSIGNED` student self-selection is refused the same
   way. Central admins can still **move** a student between slots in both modes. A `SELF_SELECT`
   event needs at least one open slot to be scheduled.
7. **Registration deadline is strict for everyone** (students, schools and central admins): after
   `registrationClosesAt` no new assignment or self-selection (409 `REGISTRATION_CLOSED`). Central
   admins may still *move* an assigned student until the event starts.
8. **Registration status** of a new registration made here: `CONFIRMED` when the exam fee is 0,
   otherwise `PENDING_PAYMENT` (the existing payment flow confirms it). An existing registration
   of the same student (unique per exam and student) without a slot receives the slot; one that
   already has a slot is a duplicate (409 `ALREADY_REGISTERED`).
9. **Eligibility** (server only): student account `ACTIVE`; `category_id` equals the event's
   category; `category_status = 'ASSIGNED'`; if the exam has its own `age_min`/`age_max`, the age
   on the event's start date (from `date_of_birth`) is inside it. Reason codes: `ACCOUNT_INACTIVE`,
   `NOT_ELIGIBLE_CATEGORY`, `CATEGORY_REVIEW_PENDING`, `AGE_OUT_OF_RANGE`, `ALREADY_ASSIGNED`.
10. **Cancel** sets the event `CANCELLED`, its slots `CANCELLED`, blocks new registrations and
    keeps every registration and slot assignment for history (nothing is deleted).
11. **Reschedule** applies to `PUBLISHED` events that have not ended. It can change `startsAt`,
    `endsAt`, `registrationClosesAt`, `registrationOpensAt` (at least one must change).
    `slotHandling`: `KEEP` (slots stay; the request fails with 409
    `RESCHEDULE_CONFLICTS_WITH_SLOTS` if any non-cancelled slot would leave the new window) or
    `SHIFT` (every non-cancelled slot moves by the same delta as `startsAt`, then the same check
    applies). Assignments stay with their slot; affected students are notified of the revised
    times (nobody is un-assigned automatically).
12. **Notifications** reuse the existing system: in-app notifications (`category: 'EXAM_SCHEDULE'`,
    `/app/student/exam-events/:id` links for students, `/app/exam-scheduling/:id` for school
    admins) and the `EXAM_SCHEDULE` email event (placeholders `studentName`, `examName`,
    `examDate`, `examLevel`, `schoolName`; sent for assignment, slot change and reschedule). A
    **cancellation sends in-app notifications only**: no cancellation email template exists yet.
    Notifications are written in the same transaction as the change; the response reports **how
    many were queued** (`notifications.students`, `notifications.schools`), never delivery.
    Recipients: students with a non-cancelled registration of the event; school admins
    (role `SCHOOL_ADMIN`, active) of every school that has such a student. Email respects the
    recipient's preference; in-app is always created.
13. **Scoping.** School admins only ever see and assign students of their own school (rows of
    other schools do not exist for them: 404 / filtered out). They see only non-draft events.
    Students see only their own registration and, in lists, only events of their category.
14. **Permissions.** Reads: `exams:read`. Manage (create, edit, schedule, reschedule, cancel,
    slots, move): `exams:manage` (central admins). New: `exam-slots:assign` (central + school
    admins) for assigning students; `exam-slots:select` (students) for self-selection. Every route
    also checks the role. Mutations are audited (`exam-events.event.created|updated|scheduled|
    rescheduled|cancelled`, `exam-events.slot.created|updated|deleted`,
    `exam-events.assignment.created|moved`, `exam-events.registration.self-selected`).

## Shapes

`Event` (list item and detail head):

```json
{
  "id": "uuid", "code": "EV-20270115-AB12", "name": "Level 1 Junior 2027",
  "status": "PUBLISHED", "phase": "REGISTRATION_OPEN", "registrationState": "OPEN",
  "templateVersion": { "versionId": "uuid", "templateId": "uuid", "version": 2, "name": "Junior Level 1", "templateType": "ACTUAL", "status": "PUBLISHED" },
  "category": { "id": "uuid", "name": "Junior" },
  "level": { "id": "uuid", "name": "Level 1", "sequence": 1 },
  "startsAt": "2027-01-15T09:00:00+05:30", "endsAt": "2027-01-15T18:00:00+05:30",
  "registrationOpensAt": null, "registrationClosesAt": "2027-01-10T23:59:00+05:30",
  "allocationMode": "SELF_SELECT",
  "durationMinutes": 60, "totalMarks": 70, "passMarks": 28,
  "cancelledAt": null, "cancelReason": null,
  "slotCount": 3, "capacity": 3000, "registeredCount": 1250, "assignedCount": 1200,
  "availableSlotCount": 2,
  "createdAt": "…", "updatedAt": "…",
  "allowedActions": { "edit": true, "schedule": false, "reschedule": true, "cancel": true, "manageSlots": true, "assign": true }
}
```

`capacity` sums non-cancelled slots; `registeredCount` counts the event's non-cancelled
registrations; `assignedCount` those with a slot; `availableSlotCount` open slots with room.
`allowedActions` are computed per caller and event by the server (the screen only reads them).
`templateVersion` is `null` for an exam created without one. Detail adds `slots: Slot[]`.

`Slot`:

```json
{ "id": "uuid", "eventId": "uuid", "label": "Morning", "startsAt": "…", "endsAt": "…",
  "capacity": 1000, "registeredCount": 1000, "remainingCapacity": 0,
  "status": "FULL", "updatedAt": "…" }
```

`status`: `OPEN`, `FULL` (registered ≥ capacity), `CANCELLED`. A cancelled slot has
`remainingCapacity: 0`. The student view omits `registeredCount` and `updatedAt`.

## Admin endpoints: `/api/v1/admin/exam-events`

Roles for reads: `PORTAL_ADMIN`, `ORGANIZATION_ADMIN`, `SCHOOL_ADMIN` (permission `exams:read`).

| Method | Path | Who | Purpose |
| ------ | ---- | --- | ------- |
| GET | `/options` | read | `categories[{id,name}]`, `levels[{id,name,sequence}]`, `allocationModes`, `phases`, `timeZone`, `limits {maxSlotCapacity, maxAssignBatch, maxReasonLength}` |
| GET | `/` | read | List. Query: `page`, `pageSize`, `sort` (`name`, `startsAt`, `registrationClosesAt`, `createdAt`; default `-startsAt`), `q` (name/code), `categoryId`, `examLevelId`, `phase`, `from`, `to` (events whose `startsAt` is in the range, ISO date-times). School admins never get drafts. |
| POST | `/` | manage | Create a DRAFT event (201) |
| GET | `/:id` | read | Event with `slots` |
| PUT | `/:id` | manage | Edit. DRAFT: any body field. PUBLISHED: only `name` (409 `EVENT_LOCKED` otherwise; use reschedule) |
| POST | `/:id/schedule` | manage | DRAFT → PUBLISHED. Body `{ expectedUpdatedAt }`. 422 `EVENT_NOT_SCHEDULABLE` with `details` |
| POST | `/:id/reschedule` | manage | See below |
| POST | `/:id/cancel` | manage | Body `{ reason, expectedUpdatedAt }`; reason 1…500 chars required |
| POST | `/:id/slots` | manage | Add a slot (201). Body `{ label?, startsAt, endsAt, capacity }` |
| PUT | `/:id/slots/:slotId` | manage | Body: any of `label`, `startsAt`, `endsAt`, `capacity` + `expectedUpdatedAt` |
| DELETE | `/:id/slots/:slotId` | manage | 204; 409 `SLOT_HAS_ASSIGNMENTS` when students are assigned (cancel the event or move them first) |
| GET | `/:id/eligible-students` | assign | Candidate pool, see below |
| POST | `/:id/slots/:slotId/assignments` | assign | Assign students, see below |
| POST | `/:id/assignments/:registrationId/move` | manage | Body `{ slotId }` |
| GET | `/:id/assignments` | read | Registrations of the event |
| GET | `/:id/history` | read | Schedule-change log (newest first, up to 100) |

**Create body** (`POST /`, strict; unknown fields rejected):
`{ name (≤200), code? (auto `EV-YYYYMMDD-XXXX` when absent), templateVersionId, categoryId,
examLevelId, startsAt, endsAt, registrationOpensAt?|null, registrationClosesAt, allocationMode }`.
`PUT` takes the same fields, all optional, plus `expectedUpdatedAt`. Errors: 400
`VALIDATION_FAILED` (`details[].field` = request field), including `templateVersionId` problems
(unknown, not published, not ACTUAL, category/level mismatch with the event). 409 `CONFLICT` for a
duplicate code or a stale `expectedUpdatedAt`.

**Slot rules** (400 field errors): `endsAt > startsAt`; slot inside the event window
(`startsAt`: "The slot must start within the exam window."); capacity integer 1…100 000. The
event must not be cancelled, closed or ended (409 `EVENT_LOCKED`). Lowering `capacity` below the
current registered count → 409 `SLOT_CAPACITY_BELOW_ASSIGNED` with
`details: [{ field: 'capacity', issue: '<n> students are already assigned to this slot.' }]`.
Moving a slot's times keeps its assignments and notifies those students (slot change).

**Reschedule body**: `{ startsAt?, endsAt?, registrationClosesAt?, registrationOpensAt?,
slotHandling: 'KEEP'|'SHIFT', reason (1…500), expectedUpdatedAt, preview?: boolean }`. Response
`200`:

```json
{ "applied": true, "valid": true,
  "event": { "…Event with slots…" },
  "impact": { "slotCount": 3, "shiftedSlotCount": 3, "affectedStudents": 1250, "affectedSchools": 12,
              "conflicts": [ { "slotId": "uuid", "startsAt": "…", "endsAt": "…", "reason": "Ends after the new exam window." } ] },
  "notifications": { "students": 1250, "schools": 14 } }
```

With `preview: true` nothing is written: `applied: false`, `valid` says whether the real call would
succeed, `impact.conflicts` lists the slots that would leave the window, `event` is the current
event and `notifications` is `null`. Without `preview`, a conflict is 409
`RESCHEDULE_CONFLICTS_WITH_SLOTS` with one `details` entry per slot
(`field: 'slots.<slotId>'`), and nothing changes. A stale `expectedUpdatedAt` is 409 `CONFLICT`.
Invalid dates are 400 with field errors. Only a `PUBLISHED` event that has not ended can be
rescheduled (409 `EVENT_LOCKED`); a `DRAFT` is edited with `PUT`.

**Cancel response** `200`: `{ "event": Event with slots, "notifications": { "students": n, "schools": m } }`.
Cancelling a cancelled event is 409 `EVENT_LOCKED`; a completed one too.

**Eligible students** `GET /:id/eligible-students?page&pageSize&q&schoolId`: the event category's
student pool in the caller's scope (school admins: their school only; `schoolId` filters for
central admins). `q` matches name. Item:

```json
{ "studentId": "uuid", "fullName": "…", "grade": 5, "school": { "id": "uuid", "name": "…" },
  "registration": { "registrationId": "uuid", "status": "CONFIRMED", "slotId": "uuid|null" },
  "eligibility": { "eligible": false, "reason": "ALREADY_ASSIGNED" } }
```

No contact details are returned. `reason` is one of the codes in decision 9 (null when eligible).

**Assign** `POST /:id/slots/:slotId/assignments` body `{ studentIds: uuid[1…maxAssignBatch] }`
(unique ids). **All or nothing.** `201`: `{ assigned: [{ registrationId, studentId, reference }],
slot: Slot, notifications: { students, schools } }`. Refusals, nothing saved:
- 409 `SLOT_FULL` (`details`: `capacity`, `registeredCount`, `requested` as `issue` text) when
  the batch does not fit (also when the slot is `CANCELLED`: 409 `SLOT_UNAVAILABLE`).
- 409 `REGISTRATION_CLOSED`, `EVENT_CANCELLED`, `ALLOCATION_MODE_MISMATCH`, `EVENT_NOT_OPEN`
  (draft or not yet open for registration).
- 422 `ASSIGNMENT_REJECTED` with one detail per bad student: `field: 'studentIds.<studentId>'`,
  `issue: '<REASON_CODE>: <readable text>'` (codes of decision 9; `OUT_OF_SCOPE` for an unknown
  student or one outside the caller's school, reported without revealing which).
Registration `reference` = `REG-` + the first 8 characters of the registration id, uppercase.

**Move** `POST /:id/assignments/:registrationId/move` `{ slotId }` → `200 { registration:
AssignmentItem, slot: Slot, notifications }`. Same capacity rules and errors as assign; the target
must belong to the event and be open; moving to the current slot is 409 `ALREADY_ASSIGNED`.
Allowed for central admins until the event starts (409 `EVENT_LOCKED` after).

**Assignments list** `GET /:id/assignments?page&pageSize&q&slotId&status&schoolId&sort`
(`sort`: `studentName`, `assignedAt`; default `-assignedAt`). Item:

```json
{ "registrationId": "uuid", "reference": "REG-1A2B3C4D", "student": { "id": "uuid", "fullName": "…", "grade": 5 },
  "school": { "id": "uuid", "name": "…" }, "status": "CONFIRMED",
  "slot": { "id": "uuid", "label": "Morning", "startsAt": "…", "endsAt": "…", "status": "OPEN" },
  "assignedAt": "…", "assignedVia": "ADMIN|SCHOOL|STUDENT|null" }
```

`slot` is `null` for a registration without a slot. Cancelled-event registrations are listed
with their slot (history). Scoped like decision 13.

**History** `GET /:id/history` → `{ data: [{ id, kind, changedAt, reason, affectedStudents,
before, after }] }` with `kind` ∈ `RESCHEDULED`, `CANCELLED`, `SLOT_CHANGED`, `SCHEDULED`;
`before`/`after` are small objects of the changed instants/capacity.

## Student endpoints: `/api/v1/student/exam-events` (role `STUDENT`, `exams:read`)

| Method | Path | Purpose |
| ------ | ---- | ------- |
| GET | `/` | Events the student may see: `PUBLISHED`/`CLOSED`/`CANCELLED` events of the student's own category that are not completed, plus any event the student is registered for. Item = Event (no admin counts: `slotCount`, `availableSlotCount` stay, `capacity`/`registeredCount`/`assignedCount` omitted) + `eligibility` + `myRegistration` |
| GET | `/:id` | The same item + `slots` (student view). 404 for an event of another category without a registration |
| POST | `/:id/registration` | Self-select a slot. Needs `exam-slots:select`. Body `{ slotId }` |

Student list item extras: `eligibility: { eligible, reason }` and `myRegistration:
{ registrationId, reference, status, slot: Slot-like|null, assignedAt } | null`.
`POST` success `201`: `{ registrationId, reference, status, confirmedAt, event, slot }`.
Errors: 409 `SLOT_FULL` (`details[0].field = 'slotId'`; the screen refetches availability),
`SLOT_UNAVAILABLE`, `REGISTRATION_CLOSED`, `EVENT_CANCELLED`, `EVENT_NOT_OPEN`, `ALREADY_REGISTERED`,
`ALLOCATION_MODE_MISMATCH`; 403 `NOT_ELIGIBLE` with `details[0].issue = '<REASON_CODE>: …'`;
404 unknown event or slot; 400 bad body. Viewing never reserves capacity.

## Storage (migration `202612090002_exam_scheduling`)

`exams` += `allocation_mode` (`ADMIN_ASSIGNED` default | `SELF_SELECT`), `cancelled_at`,
`cancelled_by`, `cancel_reason`; `ck_exams_status` gains `CANCELLED`. `exam_slots` (id,
organization_id, exam_id, label, starts_at, ends_at, capacity, status `OPEN|CANCELLED`, audit
columns; checks on times and capacity; index on `(exam_id, starts_at)`). `exam_registrations` +=
`slot_id` (FK, restrict), `slot_assigned_at`, `slot_assigned_by`, `slot_assigned_via`.
`exam_schedule_changes` (id, organization_id, exam_id, kind, before jsonb, after jsonb, reason,
affected_students, changed_by, changed_at). Nothing is ever deleted except an empty slot.

## Not built

Automatic reassignment when a slot is cancelled individually (cancel the event or move students
manually), un-assigning a student, bulk import of assignments, a cancellation email template,
delivery status of notifications in this API (the notifications module owns it), waiting lists,
and enforcing slot times when a student starts an attempt (the attempt flow is separate).

## Changes during implementation

Compatible refinements made while building the backend (the frontend should read them):

1. **Instants** are UTC ISO-8601 with `Z` (`2027-01-15T03:30:00.000Z`), like the other modules.
   The organization time zone (`options.timeZone`) is used for dates in notification texts.
2. **`slotCount`** counts **all** slots of the event (cancelled ones included), so it matches
   `slots.length`; `capacity` and `availableSlotCount` count only open slots.
3. **Student list** `GET /student/exam-events` is paginated like the admin list
   (`?page&pageSize`, `meta.pagination`).
4. **Eligibility order:** `ACCOUNT_INACTIVE`, then `CATEGORY_REVIEW_PENDING` (a student waiting
   for a category has none), then `NOT_ELIGIBLE_CATEGORY`, then `AGE_OUT_OF_RANGE`. The
   `eligible-students` pool contains only students of the event's category, so students with no
   category never appear in it; they can still be named in an assignment and are refused with
   `CATEGORY_REVIEW_PENDING`. A student of another category (without a registration) gets 404 for
   the event, not 403.
5. **New error code `ALREADY_ASSIGNED`** (409) for moving a student to the slot they already have.
6. **`expectedUpdatedAt` on slot updates is optional** (checked when sent); capacity is always
   re-checked under the slot lock.
7. **Editing a draft's window** while slots exist is 409 `RESCHEDULE_CONFLICTS_WITH_SLOTS` (one
   detail per slot, `field: 'slots.<slotId>'`) if a slot would leave the new window.
8. **Notices:** a reschedule that changes `startsAt`/`endsAt` queues `RESCHEDULED` (in-app + email
   for students, in-app for school admins); a reschedule that only changes the deadline queues an
   in-app `DEADLINE_CHANGED` notice. An assignment by a school admin notifies the students only
   (`schools: 0`); by a central admin it also notifies the school admins of the affected schools.
   A move or a slot time change queues a `SLOT_CHANGED` notice for the affected student(s).
9. **Re-booking:** a student whose registration was cancelled is reactivated (same registration
   id) when assigned or when they select a slot again.
10. **A slot referenced by any registration** (even a cancelled one) cannot be deleted
    (409 `SLOT_HAS_ASSIGNMENTS`).
11. **Student visibility:** a student sees drafts never, events of their own category that are
    scheduled and not ended, cancelled events that have not ended, and any event they have a
    registration for (including cancelled, completed ones).
12. The history `before`/`after` objects carry `startsAt`, `endsAt`, `registrationOpensAt`,
    `registrationClosesAt` (reschedule), `slotId`/`startsAt`/`endsAt`/`capacity` (slot change),
    or `status` (scheduled, cancelled).

