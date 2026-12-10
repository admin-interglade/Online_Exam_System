# Exam scheduling (admins, schools, students)

The full contract (every path, field, code and decision) is the backend's:
`oes-backend/docs/exam-scheduling-api.md`. This page lists what the screens use and how they use
it. Nothing here is guessed: paths are in `services/endpoints/exam-scheduling-endpoints.ts`, the
only parsers are in `services/exam-scheduling/exam-scheduling-service.ts`, and a response that
lacks a required value becomes an error state instead of a default.

An **exam event** is an exam with a window, a registration deadline and optional slots. R20 to R22
(`/admin/exams`) are unchanged and not used by these screens.

## Screens

| Screen                                                                                   | Path                                         | Who                                                                           |
| ---------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------- |
| Dashboard                                                                                | `/app/exam-scheduling`                       | Portal/Organization admin, School admin (`exams:read`; schools see no drafts) |
| Create / edit                                                                            | `/app/exam-scheduling/new`, `/:eventId/edit` | Central admins (`exams:manage`)                                               |
| Details (Overview, Slots, Registrations, Schedule history; Reschedule, Cancel, Schedule) | `/app/exam-scheduling/:eventId`              | Read; actions per `allowedActions`                                            |
| Assign students                                                                          | `/app/exam-scheduling/:eventId/assign`       | Central and school admins (`exam-slots:assign`)                               |
| Exam schedule (student)                                                                  | `/app/student/exam-events`                   | Students (`exams:read`)                                                       |
| Exam event (student)                                                                     | `/app/student/exam-events/:eventId`          | Students; choosing needs `exam-slots:select`                                  |

Route guards are for usability. The backend authorizes every call, scopes a school admin to their
own students and decides eligibility, the deadline and capacity.

## Endpoints used

Admin (`/admin/exam-events`): `GET /options`, `GET /` (page, pageSize, sort, q, categoryId,
examLevelId, phase, from, to), `POST /`, `GET|PUT /:id`, `POST /:id/schedule`,
`POST /:id/reschedule` (with `preview: true` for the impact), `POST /:id/cancel`,
`POST /:id/slots`, `PUT|DELETE /:id/slots/:slotId`, `GET /:id/eligible-students`,
`POST /:id/slots/:slotId/assignments`, `POST /:id/assignments/:registrationId/move`,
`GET /:id/assignments`, `GET /:id/history`. Templates for the form come from the existing
`GET /admin/exam-templates/usable-versions`.

Student (`/student/exam-events`): `GET /` (page, pageSize), `GET /:id`, `POST /:id/registration`.

## How the screens behave

- **Server state only.** The headline status (Draft, Scheduled, In progress, Completed,
  Cancelled) comes from the server's `phase`; the registration text from `registrationState`.
  Slot capacity, registered and remaining numbers, `allowedActions` and eligibility are shown as
  returned and never recomputed. Every change re-reads the event.
- **Time zone.** Admin dates are shown and entered in the organization's `timeZone` from
  `/options` and sent as ISO instants with that zone's offset (`utils/zoned-time.ts`). Student
  responses carry no zone name, so students see times in their own zone with its abbreviation.
- **Create/edit.** Validation mirrors the contract (start before end; deadline required and not
  after the start; opening before the deadline). A scheduled event can only be renamed; dates
  change through Reschedule. Backend field problems appear next to the field; entries are kept.
- **Slots.** Positive whole capacity within the limit, times inside the exam window.
  `SLOT_CAPACITY_BELOW_ASSIGNED` and `SLOT_HAS_ASSIGNMENTS` are shown as refusals; success is
  announced only after the backend answers. A full slot is flagged in text.
- **Reschedule.** Form, then a preview (`preview: true`, nothing saved) showing affected students,
  schools and conflicting slots, then an explicit confirmation. The result text is "N students and
  M schools were queued for notification": queued counts from the response, never delivery. After
  a conflict (`CONFLICT`) or an unknown outcome (timeout, network) the event is re-read and the
  preview must be repeated before a retry.
- **Cancel.** Event name and time, a warning, a required reason, then the confirmed outcome with
  queued counts. Registrations stay listed; assignment and the manage actions disappear because
  `allowedActions` and `registrationState` say so.
- **Assignment.** The pool, eligibility reasons and capacity come from the backend. Ineligible
  students cannot be selected. The assignment is all or nothing: a 422 `ASSIGNMENT_REJECTED`
  shows each student's reason (`studentIds.<id>` with a `CODE: text` issue) and keeps the
  selection. `SLOT_FULL`, `REGISTRATION_CLOSED`, `EVENT_CANCELLED`, `ALLOCATION_MODE_MISMATCH`
  explain themselves and refresh availability. A school admin gets no school filter.
- **Student self-selection.** Slots show their date, time and remaining places. Viewing reserves
  nothing; only the confirmed booking does. `SLOT_FULL` refreshes the slots and invites another
  choice. The confirmation shows the event, the slot and the registration reference. Choosing is
  offered only when the event is `SELF_SELECT`, registration is `OPEN`, the student is eligible and
  has no slot yet.
- **Notifications.** No delivery mechanism lives in the frontend. Backend notifications use the
  existing `EXAM_SCHEDULE` category (already labelled "Exam schedule"); their in-app links
  (`/app/student/exam-events/:id`, `/app/exam-scheduling/:id`) are registered routes, so they open.

## Open questions for the backend

1. Student responses have no organization time zone name (see above).
2. The student list is paginated (`?page&pageSize`, `meta.pagination`, per the backend's
   "Changes during implementation"); the screen requests 20 per page and shows paging when there
   are more. Instants arrive as UTC (`Z`); the screens convert them, so only the display zone
   matters.
3. The frontend's older `ExamPublicationStatus` (student categories) does not know `CANCELLED`
   or `SCHEDULED`/`CLOSED`/`ARCHIVED`; it is unrelated to the event `phase` used here.
