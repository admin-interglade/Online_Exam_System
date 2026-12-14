# Level 3 (in-person): shortlist, venues, slots, allocation, attendance, admit cards

Single source of truth for backend AND frontend. Routes under `/api/v1`. Envelopes `{ data }` /
`{ error: { code, message, details } }` (not the ticket's `success`), session cookie, UUID ids,
UTC `Z` instants, dates `YYYY-MM-DD`, clock times `HH:mm`. Builds on
[level-eligibility-api.md](level-eligibility-api.md), [exam-evaluation-api.md](exam-evaluation-api.md)
and [exam-scheduling-api.md](exam-scheduling-api.md). Level 3 is an in-person exam (level sequence
3): the online engine never starts it. `level3ExamId` / `examId` is an `exams` row of a Level 3
level; `level2ExamId` an `exams` row of Level 2 (same organization, same category).

## Decisions (confirm with the business)

1. **Qualified** = the student's finalized Level 2 result: `results.status = 'PUBLISHED'`,
   `outcome = 'PASS'`, active evaluation, from the published ranking. Generation is refused (409
   `LEVEL2_NOT_PUBLISHED`) until the Level 2 exam's results are published. `score` and `rank` come
   from the Level 2 ranking tables (competition ranks), never from the client.
2. **Criteria** (`minimumScore`, `maximumRank`, optional `categoryCutoffs[]`
   `{categoryId, minimumScore?, maximumRank?}`); all optional, combined with AND; a student is
   shortlisted when qualified AND every given criterion passes. Stored per Level 3 exam in
   `level3_exam_config` together with `criteriaVersion` (integer, +1 whenever the criteria change),
   `attendanceConfirmationOpensAt/ClosesAt` (nullable = always open until the exam starts),
   `admitCardsPublishedAt` (null until published). Generating with the same criteria again is a
   no-op (same `criteriaVersion`, no duplicates; 200 with `unchanged: true`).
3. **Shortlist rows** are unique per `(exam_id, student_id)`. Re-generation with new criteria
   updates `shortlist_status` (`SHORTLISTED` | `NOT_SHORTLISTED`) and `criteria_version`; a student
   who has an active allocation cannot become `NOT_SHORTLISTED` silently: the row is kept
   `SHORTLISTED` and counted in `blockedByAllocation` of the summary.
4. **Generating the shortlist also creates the Level 3 eligibility** (existing
   `exam_level_eligibilities`, idempotent, reuse `level-eligibility` internals) for shortlisted
   students and notifies students and their schools once per `(student, exam, criteriaVersion)`.
5. **Venue** belongs to a Level 3 exam. Slots belong to a venue (own tables, not `exam_slots`, which
   are registration slots). Venue capacity ≥ 1; slot capacity ≤ venue capacity; end > start;
   reporting ≤ start; no overlapping slots on the same venue and date; a venue can't be deleted
   when it has allocations (409 `VENUE_HAS_ALLOCATIONS`); deactivation (`status` `ACTIVE` |
   `INACTIVE`) keeps history and refuses new allocations; capacity cannot go below allocated
   (409 `CAPACITY_BELOW_ALLOCATED`); same for slot capacity. A slot's `status` `ACTIVE`|`INACTIVE`.
   Allocated counts are always counted on the server (non-cancelled allocations), never stored.
6. **Allocation** (`level3_allocations`): unique active allocation per `(exam_id, student_id)`
   (partial unique index where `allocation_status = 'ACTIVE'`), unique `roll_number` per exam
   (`L3-` + zero-padded 5-digit sequence per exam, generated transactionally). Capacity is enforced
   inside the transaction by locking the slot row and counting (the same technique as
   exam-scheduling slot booking), so concurrent allocations never exceed capacity.
   `allocation_status`: `ACTIVE` | `CANCELLED`. `attendance_status`: `PENDING` | `CONFIRMED`.
7. **Auto allocation** strategies: `LOCATION` (student's city/state matches venue's, then others),
   `SCHOOL` (keep a school's students together in one slot where capacity allows), `CAPACITY`
   (fill slots in order), `BALANCED` (spread evenly across slots). Students are processed by Level
   2 rank. Students without a fit stay pending (`pendingAllocation`). Whole run is one
   transaction per student batch (a failure of one student does not lose the others); result has
   `allocated`, `pendingAllocation`, `failed`. Idempotent (already allocated students are skipped).
8. **Reallocation** (`PUT .../allocations/:id`) writes a `level3_allocation_history` row (previous
   and new venue/slot, reason ≥ 3 chars, actor), keeps the roll number and resets
   `attendance_status` to `PENDING`; if an admit card was generated it is superseded
   (`SUPERSEDED`) and a new version is issued automatically when the old one was published;
   student and school are notified. Cancel of an allocation (`DELETE .../allocations/:id`,
   reason required) sets `CANCELLED` and cancels the admit card.
9. **Attendance confirmation**: only the owning student; allocation ACTIVE; inside the confirmation
   window and before the slot starts; `confirmed: true` only (a student cannot un-confirm: 409
   `ALREADY_CONFIRMED` for a repeat is idempotent 200 with the original time). Audited; the school
   is notified (queue).
10. **Admit card**: one record per allocation per `document_version`, `status` `GENERATED`
    (admin only) → `PUBLISHED` (students may download) → `SUPERSEDED` | `CANCELLED`. Generate is
    idempotent: an allocation that already has a current (not superseded/cancelled) card is
    returned unchanged. Students download only when the card is `PUBLISHED`,
    the allocation is ACTIVE **and attendance is CONFIRMED** (409 `ATTENDANCE_NOT_CONFIRMED`
    otherwise). Publishing (`POST .../admit-cards/publish`) sets published for all current cards of
    the exam and notifies students and schools. The PDF is rendered on demand (pdfkit; add the
    `qrcode` package) and not stored: `pdf_storage_key` stays null. It contains organization name,
    exam name, "Level 3", student photo (if the profile has one, else a placeholder box), name,
    student number, roll number, school, venue name and full address, date, reporting time,
    start/end time, instructions, admit card number and a QR code.
11. **QR token**: `v1.<base64url(payload)>.<base64url(HMAC-SHA256)>` where payload is
    `{ c: admitCardId, v: documentVersion }` only (no personal data), key from a config secret
    (`ADMIT_CARD_SIGNING_SECRET`, required in production, a dev default otherwise; add it to
    `.env.example` and the config schema). The QR encodes
    `{PUBLIC_APP_URL}/admit-card/verify/{token}` (use the frontend base URL setting that exists;
    else the env value). Verification re-reads the card server-side; constant-time compare.
12. **Schools**: a SCHOOL_ADMIN sees only students of their own school (shortlist, allocations,
    admit cards list); they cannot mutate. Students see only their own data. Portal/organization
    admins manage. Permissions: reuse `exams:manage` for every mutation and `exams:read` for
    admin reads (add `level3:*` only if the permission matrix needs it); the public verify
    endpoint is unauthenticated and rate limited (60/min per address).
13. **Notifications** go through the existing queues (in-app via the student notification
    service; email via `EmailNotificationQueue.enqueue` with idempotency keys; school admins get
    an in-app/email message about their students in one summary per event where possible). Types:
    `LEVEL_3_SHORTLISTED`, `LEVEL_3_VENUE_ALLOCATED`, `LEVEL_3_ALLOCATION_CHANGED`,
    `LEVEL_3_ADMIT_CARD_AVAILABLE`, `LEVEL_3_ATTENDANCE_CONFIRMED` (school). Use the existing
    notification category that fits (`EXAM_SCHEDULE`) and the existing email catalog pattern.
    Notification failures never roll back the business transaction (enqueue in the same
    transaction only where the queue table is the outbox; otherwise after commit, swallow+log).
14. **Audit**: shortlist generate/publish/change, venue/slot create/update/deactivate, allocate,
    reallocate, cancel, attendance confirmation, admit card generate/publish/download(admin),
    verification (logged to the audit/observability log, not the student-facing data).

## Admin endpoints (`/admin/exams/level-3`, `exams:manage` mutate / `exams:read` read)

### Shortlist
- `GET /shortlist/config?examId=` → `{ examId, examName, level2ExamId, level2ExamName,
  level2ResultsPublished, criteria: { minimumScore, maximumRank, categoryCutoffs[] },
  criteriaVersion, attendanceConfirmation: { opensAt, closesAt }, admitCardsPublishedAt }`.
- `PUT /shortlist/config` body `{ examId, level2ExamId, criteria, attendanceConfirmation? }` saves
  the config (criteriaVersion+1 when criteria changed). Validates minimumScore ≥ 0,
  maximumRank ≥ 1, window opens < closes.
- `GET /shortlist?examId=&search=&schoolId=&city=&status=&qualification=&page=&pageSize=&sort=`
  → `{ data: { summary: { level2Candidates, qualified, shortlisted, notShortlisted, pending },
  items: [{ id, studentId, studentName, applicationNumber, schoolId, schoolName, city,
  level2Score, level2Rank, level2Percentile, qualificationStatus ('QUALIFIED'|'NOT_QUALIFIED'),
  shortlistStatus, criteriaVersion, allocation: { allocationId, rollNumber } | null }],
  pagination }` (the list envelope used by the level-eligibility list: pagination inside `data`).
- `POST /shortlist/generate` body `{ level3ExamId, level2ExamId, criteria }` → 200
  `{ examId, totalCandidates, qualified, shortlisted, notShortlisted, blockedByAllocation,
  criteriaVersion, unchanged }`.
- `POST /shortlist/publish` body `{ examId }` → sends the shortlist notifications (idempotent) and
  stamps `shortlistPublishedAt`; response `{ examId, notified, publishedAt }`. Students only see
  Level 3 once published.

### Venues and slots
- `POST /venues` body `{ examId, name, address, city, state, pincode, latitude?, longitude?,
  capacity, contactPerson?, contactNumber?, contactEmail? }` → 201 venue.
- `PUT /venues/:venueId` (same fields partial, `status`, `expectedUpdatedAt`), `GET /venues?examId=`
  → `[{ id, examId, name, address, city, state, pincode, latitude, longitude, capacity,
  contactPerson, contactNumber, contactEmail, status, allocatedCount, availableCapacity,
  slotCount, updatedAt }]`, `DELETE /venues/:venueId` (409 when allocations exist).
- `POST /venues/:venueId/slots` body `{ examDate, reportingTime, startTime, endTime, capacity }` →
  201 slot; `PUT /venues/:venueId/slots/:slotId` (partial + `status`), `GET
  /venues/:venueId/slots` → `[{ id, venueId, examDate, reportingTime, startTime, endTime,
  capacity, status, allocatedCount, availableCapacity }]`, `DELETE` (409 with allocations).
  Venue or slot changes after admit cards are published supersede/reissue the affected cards and
  notify (decision 8).

### Allocation
- `POST /allocations/auto` body `{ examId, allocationStrategy, studentIds[] (empty = all
  shortlisted unallocated), venueIds[] (empty = all active) }` → `{ allocated, pendingAllocation,
  failed, failures: [{ studentId, reason }] }`.
- `POST /allocations` body `{ examId, studentId, venueId, slotId }` → 201 allocation.
- `PUT /allocations/:allocationId` body `{ venueId, slotId, reason }` → allocation.
- `DELETE /allocations/:allocationId` body `{ reason }`.
- `GET /allocations?examId=&venueId=&slotId=&search=&attendanceStatus=&admitCardStatus=&page=
  &pageSize=` → `{ data: { items: [{ id, studentId, studentName, schoolName, city, rollNumber,
  venueId, venueName, examDate, slotId, startTime, endTime, reportingTime, attendanceStatus,
  confirmedAt, admitCardStatus (null|'GENERATED'|'PUBLISHED'|'SUPERSEDED'|'CANCELLED'),
  allocationStatus }], pagination, summary: { allocated, unallocated, confirmed } } }`.
- `GET /allocations/:allocationId/history` → `[{ previousVenue, previousSlot, newVenue, newSlot,
  reason, changedBy, changedAt }]`.

### Admit cards
- `POST /admit-cards/generate` body `{ examId, allocationIds[] (empty = all allocated) }` →
  `{ generated, alreadyExisting, skipped: [{ allocationId, reason }] }`.
- `POST /admit-cards/publish` body `{ examId }` → `{ published, notified, publishedAt }`.
- `GET /admit-cards?examId=&status=&search=&page=&pageSize=` list (card number, student, roll,
  status, version, generatedAt, publishedAt).
- `GET /admit-cards/:admitCardId` → the PDF (`application/pdf`, `Content-Disposition:
  attachment; filename="admit-card-<roll>.pdf"`, `Cache-Control: private, no-store`).
- `POST /admit-cards/bulk-download` body `{ examId, allocationIds[] (max 200) }` → a ZIP of the
  PDFs (`application/zip`; add a zip lib or stream a simple store-only archive) or 400 when over
  the max.

## Student endpoints (`/student/exams/level-3`, role STUDENT)
- `GET /allocation` → `{ eligible, shortlisted, shortlistPublished, allocation: { allocationId,
  examId, examName, venueName, address, city, state, pincode, examDate, reportingTime, startTime,
  endTime, rollNumber } | null, attendanceStatus ('PENDING'|'CONFIRMED'|null), confirmation:
  { opensAt, closesAt, open }, admitCardStatus ('NOT_AVAILABLE'|'AVAILABLE'|'DOWNLOADED'?) }`.
  Keep `admitCardStatus` to `NOT_AVAILABLE` | `AVAILABLE` (available = published and attendance
  confirmed). `eligible: false` with `reason` (`LEVEL_2_NOT_QUALIFIED`, `NOT_SHORTLISTED`,
  `SHORTLIST_NOT_PUBLISHED`) when not.
- `POST /attendance-confirmation` body `{ allocationId, confirmed: true }` → `{ confirmed: true,
  confirmedAt }`.
- `GET /admit-card` → the PDF (rules in decision 10; 404 when none, 403/409 per rule).
Student ids never appear in a URL or body.

## Public verification
- `GET /api/v1/exams/level-3/admit-cards/verify/:token` (no session, 60/min per address) →
  `{ valid, status ('VALID'|'CANCELLED'|'SUPERSEDED'|'NOT_PUBLISHED'|'EXPIRED'|'INVALID'),
  studentName, rollNumber, examDate, venue, slot: 'HH:mm - HH:mm' }` with only these fields (name
  and details are omitted when `valid` is false and the token is INVALID). Logs each verification.
  `EXPIRED` = the slot's date has passed by more than 1 day.

## Storage
Migration `202612170001_level3`: `level3_exam_config`, `level3_shortlists`, `level3_venues`,
`level3_slots`, `level3_allocations` (partial unique `(exam_id, student_id) WHERE
allocation_status='ACTIVE'`, unique `(exam_id, roll_number)`), `level3_allocation_history`,
`level3_admit_cards` (unique `(allocation_id, document_version)`), `level3_roll_sequences`
(per exam counter). Indexes on every filter above.

## Not built
SMS/WhatsApp delivery, stored PDFs, geocoding/distance from lat-long (LOCATION matches by
city/state text), a venue-staff scanning app (the verify URL is a simple public page), an
attendance (present/absent) marking on exam day.

## Changes during implementation
- **Signing secret.** `ADMIT_CARD_SIGNING_SECRET` is optional: unset, it is derived from `COOKIE_SECRET` (rotating that secret then invalidates printed QR codes), so it is NOT required in staging or production (config.test and deploy tests stay as they were). `PUBLIC_APP_URL` (optional) defaults to the first CORS origin; the QR code encodes `{base}/admit-card/verify/{token}`.
- **Shortlist rows hold every Level 2 candidate** with a published result (qualified or not); `pending` in the summary is the qualified students (live Level 2 data) without a shortlist row yet. A student with an active allocation who stops matching the criteria stays SHORTLISTED (counted in `blockedByAllocation`).
- **Eligibility** is created for the shortlisted students directly (idempotent insert into `exam_level_eligibilities`, no extra "qualified for Level 3" notification: the shortlist publication notifies once).
- **Shortlist publication** (`POST /shortlist/publish`) is what students and schools react to: before it, `GET /student/exams/level-3/allocation` answers `eligible: false, reason: SHORTLIST_NOT_PUBLISHED`. `reason` values: `LEVEL_2_NOT_QUALIFIED`, `NOT_SHORTLISTED`, `SHORTLIST_NOT_PUBLISHED`, `NO_EXAM`.
- **Application number** does not exist in the data model: it is derived, `APP-` + the first 8 hex characters of the student id (upper case).
- **Admit card number** is `ADM-<6 hex of the exam id>-<roll number>-<version>` (roll numbers restart for every exam).
- **LOCATION strategy** matches the school's city, then state (the student's address text when the school has none); a student without a match in an active venue stays pending (never sent to a far venue). Students are processed in Level 2 rank order.
- **Venue capacity** is a total: an allocation also needs the venue's active allocations to be below the venue capacity (slot capacity may not exceed it either). Deleting a venue or slot that ever had an allocation (even a cancelled one) is refused (`VENUE_HAS_ALLOCATIONS` / `SLOT_HAS_ASSIGNMENTS`); deactivate it instead. Deactivating a slot with active allocations is refused.
- **Venue or slot changes** (name/address/city/state/pincode, or a slot's date or times) supersede the current admit cards of the affected allocations (a published card is replaced by a new published version, a generated one by a new generated version), reset the attendance confirmation to PENDING, and notify students and one summary per school.
- **Cancel** is `DELETE /allocations/:id` with body `{ reason }`; response `{ id, allocationStatus: 'CANCELLED' }`.
- **Notifications** use the in-app category `EXAM_SCHEDULE` (the notification table has no type column; the type name is the email idempotency prefix) and two new email events, `LEVEL3_UPDATE` (student) and `LEVEL3_SCHOOL_UPDATE` (school administrators), whose default templates the migration seeds for existing organizations (a new organization needs them created, as with the other events). School administrators also get in-app notifications. They run after the transaction commits and never roll it back.
- **New error codes**: `LEVEL2_NOT_PUBLISHED`, `VENUE_HAS_ALLOCATIONS`, `CAPACITY_BELOW_ALLOCATED`, `ATTENDANCE_NOT_CONFIRMED`, `CONFIRMATION_CLOSED`, `SLOT_OVERLAP`, `VENUE_INACTIVE` (all 409); `SLOT_FULL`, `ALREADY_ASSIGNED`, `SLOT_UNAVAILABLE`, `SLOT_HAS_ASSIGNMENTS` (existing, 409); `NOT_ELIGIBLE` (403) for a student who is not shortlisted.
- **Attendance** is confirmed with `confirmed: true` only (`false` is 400); a repeat returns the first `confirmedAt`. The student's `admitCardStatus` is `AVAILABLE` once the card is published AND attendance is confirmed. The admit card download for a student with no allocation or no published card is a 404.
- **Photo**: the profile photo is read from object storage when present (JPEG and PNG are drawn; any other type or a failed read leaves the placeholder box).
- **Bulk download** is a store-only ZIP built with `fflate`; allocations without a current card are skipped (404 when none is left).
- **Not built** (as listed above): SMS/WhatsApp, stored PDFs, geocoded distance, attendance marking on exam day; also no admin endpoint to re-run the Level 3 eligibility sweep (generation does it).
