# School student registration and management API

Backend module `src/modules/school-students`. A School Admin registers one student at a time for
their own school, then lists, searches, views, corrects, deactivates and reactivates their school's
students and re-sends activation links. A student registered this way completes guardian consent
at first sign-in. Bulk registration is in [school-bulk-uploads-api.md](school-bulk-uploads-api.md).
Decision record: [ADR 0013](adr/0013-school-student-registration-and-bulk-uploads.md).

Rules marked **To confirm** are assumptions awaiting business sign-off.

## Access

| Endpoint group                       | Needs                                                             |
| ------------------------------------ | ----------------------------------------------------------------- |
| `GET /api/v1/school-admin/students*` | role `SCHOOL_ADMIN`, `students:read`, a school in session         |
| Writes under the same prefix         | role `SCHOOL_ADMIN`, `students:manage`, a school                  |
| `/api/v1/student/guardian-consent`   | the signed-in student (`students:read`, `student-profile:update`) |

- **The school comes only from the session** (`principal.tenant.schoolId`). No request accepts a
  school id. Query and body schemas are strict, so `schoolId` (or any other unknown field) is a 400. A School Admin without a school is 403 `reason: no-school-scope`. An inactive school is 403.
- Every query filters by organization **and** school. A student of another school (same
  organization or not) is a 404, never a 403, so ids reveal nothing.
- No new permission: School Admins already hold these, scoped to their school.

## Endpoints (`/api/v1/school-admin/students`)

All responses use the `{ data }` envelope.

| Method | Path                     | Purpose                                                         |
| ------ | ------------------------ | --------------------------------------------------------------- |
| GET    | `/options`               | Grades, genders, categories, field limits, consent age, school  |
| GET    | `/category-preview`      | `?dateOfBirth&grade`: the category the student would get        |
| GET    | `/`                      | Paged list with search and filters                              |
| POST   | `/`                      | Register one student: 201, or 200 when `requestId` is replayed  |
| GET    | `/:id`                   | Detail: profile, category, activation, consent, allowed actions |
| PATCH  | `/:id`                   | Correct details (`reason` required)                             |
| POST   | `/:id/deactivate`        | Deactivate (`reason` required)                                  |
| POST   | `/:id/reactivate`        | Reactivate                                                      |
| POST   | `/:id/activation/resend` | New activation link by email and SMS                            |

### Register: `POST /`

Body (strict): `name`, `dateOfBirth` (`YYYY-MM-DD`), `grade` (1–12), `gender`
(`MALE|FEMALE|OTHER|PREFER_NOT_TO_SAY`), `parentGuardianName`, `email`, `mobile`, `address`,
optional `guardianEmail`, `guardianMobile`, and `requestId` (UUID, generated once per form).

- Field rules are the self-registration rules (`studentFieldsSchema`, shared with bulk uploads):
  age 4–25 on the program's date (Asia/Kolkata), mobile normalised to digits with an optional `+`,
  email lower-cased.
- The school is the session's. The category is assigned automatically from age and grade; when no
  category or several match, the student is saved with category `PENDING_REVIEW` and a reason.
- **Duplicates**: an email or mobile already used by any account is 409 `DUPLICATE_*` with
  `details[].field` = `body.email` / `body.mobile`.
- **Idempotency**: the same `requestId` from the same school returns the student created the first
  time (200) instead of a second account.
- The account is created as `PENDING_PAYMENT`, like a self-registration (**To confirm**), with an
  unusable password. An activation link (an `account_invitations` token, TTL
  `AUTH_INVITATION_TTL_HOURS`) goes by email and by SMS; each channel's outcome is stored
  (`SENT|FAILED`) and audited, and a failed send does not undo the registration.
- The student sets a password through the existing `POST /api/v1/auth/invitations/accept`.
- **Guardian consent**: required when the student is under 18 (**To confirm**), stored as
  `PENDING`; otherwise `NOT_REQUIRED`. Consent is given by the student's guardian at the
  student's first sign-in (**To confirm**), never by the School Admin.

### List: `GET /`

Query: `q` (name, email or mobile, partial), `grade`, `category` (a category id or
`PENDING_REVIEW`), `status` (`ACTIVE|PENDING_PAYMENT|DEACTIVATED|MERGED`), `activation`
(`PENDING|EXPIRED|COMPLETED`), `consent` (`PENDING|GIVEN|NOT_REQUIRED`), `page`, `pageSize`
(≤ 100), `sort` (`name`, `grade`, `registeredAt`, `-` for descending; default `-registeredAt`).

Lists the school's students, whether registered by the school, in bulk, or self-registered with
this school (`registeredBySchool` tells them apart).

### Correct: `PATCH /:id`

Body: any of the registration fields plus a required `reason`. At least one field must change.

- Name, date of birth, grade, gender, guardian and address changes go through the student
  management corrections service, so history, audit and category recalculation behave exactly as
  for an Organization Admin's correction. A category change is audited separately.
- **Email and mobile** can be changed only while activation is pending (a typo before the student
  ever signed in). The old link is revoked and a new one is sent to the new address. After
  activation it is 409 `STUDENT_CONTACT_LOCKED`; the student changes it through their own profile.

### Deactivate and reactivate

`POST /:id/deactivate` with `{ reason }` ends the student's sessions and blocks sign-in; payments,
results and history are kept. `POST /:id/reactivate` restores access. Both are idempotent and
audited. Merged students allow neither.

### Re-send activation: `POST /:id/activation/resend`

Rotates the token (the old link stops working) and sends email and SMS again. 409
`ACTIVATION_ALREADY_COMPLETED` after activation; 429 `ACTIVATION_RESEND_COOLDOWN` with
`Retry-After` within 60 seconds of the previous send.

## Guardian consent (`/api/v1/student/guardian-consent`)

- `GET /`: the signed-in student's consent: `status` (`PENDING|GIVEN|NOT_REQUIRED|NOT_APPLICABLE`
  for students not registered by a school), the statement and its `version`, and, once given, who
  gave it and when.
- `POST /`: body `{ guardianName, guardianRelationship (MOTHER|FATHER|LEGAL_GUARDIAN|OTHER),
accepted: true, version }`. Records the consent with the time, IP address and user agent. 409
  when it is not pending; 400 `VALIDATION_FAILED` when `version` is not the current statement's.

## Audit events

`school-students.student.registered`, `.student.updated`, `.category.changed`,
`.activation.sent` / `.activation.failed` (every send, including re-sends, with the per-channel
outcome), `.student.deactivated`, `.student.reactivated`, `school-students.consent.given`.
Metadata never contains passwords or tokens.

## Tables

- `school_student_registrations` (migration `202612040001`): who registered the student, from
  which school, by hand or in bulk (`bulk_upload_id`, `bulk_upload_row`), the idempotency
  `request_id`, and per-channel activation status and send count.
- `guardian_consents`: one row per student with consent status, guardian contacts, and the record
  of consent (name, relationship, statement version, time, IP, user agent).

## To confirm

- New students start as `PENDING_PAYMENT`, like self-registrations.
- Consent is required under 18 and is given at the student's first sign-in.
- Email and mobile are locked once the student has activated their account.
- Re-send cooldown of 60 seconds.
