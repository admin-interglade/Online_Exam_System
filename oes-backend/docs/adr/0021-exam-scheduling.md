# 0021. Exam scheduling: events on `exams`, counted slot capacity, strict deadline, queued notices

- Status: Proposed (2026-12-09). The rules marked "to confirm" in
  [exam-scheduling-api.md](../exam-scheduling-api.md) await product sign-off.
- Context: the Portal Admin story "Schedule exams with date/time windows and optional slots". It
  covers exam events, registration deadlines, slots with capacity, assignment by administrators
  and schools or by students themselves, rescheduling, cancellation and the notifications that
  follow.

## Context

The API specification has R20-R22 (`/admin/exams`) and nothing for scheduling. The `exams` table
already holds a window (`starts_at`, `ends_at`), a registration window, a category, a level and a
status, and `exam_registrations` already records who is enrolled. What is missing is slots,
their capacity, the way a student gets into one, and a history of schedule changes. A slot that
is 1 000 places big is booked by many people at once, so "there was room when I looked" is not a
guarantee; and a student may be moved or an event cancelled after hundreds of people were told
their date.

## Decision

1. **An event is an `exams` row.** No second "event" table. R20-R22 keep their meaning; the event
   endpoints (`/admin/exam-events`) require a published ACTUAL template version (ADR 0020) and
   copy its duration, total marks and pass marks. `exams.status` gains `CANCELLED`; `PUBLISHED`
   is the "scheduled" state and the public calendar keeps working unchanged.
2. **The phase is derived on the server** (`derivePhase`, with an identical SQL filter): draft,
   scheduled, registration open, registration closed, in progress, completed, cancelled. Screens
   never compute it from dates.
3. **Capacity is counted, never stored.** The registered count of a slot is
   `count(registrations where slot_id = slot and status <> 'CANCELLED')`, taken after locking the
   slot row (`for update`) in the same transaction that books. Assigning, moving and
   self-selecting all do this, so concurrent bookings cannot exceed the capacity. The exam row is
   held `for share` while booking and `for update` while rescheduling or cancelling, so a booking
   cannot slip into an event that is being cancelled.
4. **One strict deadline.** After `registration_closes_at` nobody books (students, schools or
   central admins): 409 `REGISTRATION_CLOSED`. Central admins can still move a registered
   student until the exam starts. The deadline may not be after the start.
5. **Two allocation modes, never mixed.** In `SELF_SELECT` only students book; in
   `ADMIN_ASSIGNED` only administrators and schools do. Central admins can move students in both.
6. **Assignment is all or nothing.** A batch with any ineligible, duplicate or out-of-scope
   student, or one that does not fit, saves nothing and names every problem
   (`ASSIGNMENT_REJECTED` with `CODE: text` details, or `SLOT_FULL`). Out-of-scope students are
   reported as `OUT_OF_SCOPE` without saying whether they exist.
7. **School scope is a query condition**, not a post-filter: a school admin's reads and
   assignments are constrained to `school_id`, and they never see drafts.
8. **Reschedule has an explicit slot policy.** `KEEP` fails when a slot would leave the new
   window; `SHIFT` moves every slot by the same delta. A `preview` call reports the impact
   (slots, students, schools, conflicts) without writing. Assignments stay with their slot.
9. **Cancel keeps everything.** The event and its slots become `CANCELLED`; registrations and
   assignments stay for the record; new bookings are refused.
10. **Notifications reuse the existing system** inside the same transaction: in-app
    `EXAM_SCHEDULE` notifications for students and school admins, and the `EXAM_SCHEDULE` email
    event for assignment, slot change and reschedule. A cancellation is in-app only (no
    cancellation email template yet). Responses report how many were **queued**; delivery stays
    with the notification modules and is never claimed here.
11. **Every schedule change is logged** in `exam_schedule_changes` (scheduled, rescheduled,
    cancelled, slot changed) with before/after values, reason and affected students, next to
    the audit events.

## Consequences

- A migration (`202612090002`) adds columns to `exams` and `exam_registrations`, two tables and
  two permissions (`exam-slots:assign`, `exam-slots:select`).
- Counting registrations per slot on every read is a sub-query per slot. Slots per event are few
  and `exam_registrations(slot_id)` is indexed; if events grow to thousands of slots, store a
  maintained counter, still updated under the same lock.
- A slot used by any registration, even a cancelled one, cannot be deleted: it is history.
- The registered student of a cancelled event is not moved automatically; rebooking follows a
  business rule that is not defined yet.
- Notifications are sequential inserts in the request transaction. A reschedule of a very large
  event (tens of thousands of students) should move to a background job.
- Enforcing slot times when a student starts an attempt is not part of this decision.
