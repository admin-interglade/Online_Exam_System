# Competition registration (student enrollment in an exam)

**Status:** **proposed by the frontend, pending backend confirmation** (README "Pending API
contracts" #25). The backend already has the `exam_registrations` table
(`PENDING_PAYMENT` → `CONFIRMED` / `CANCELLED`) but no student endpoint to create a row. If the
endpoint ends up different, update
`src/services/endpoints/competition-registration-endpoints.ts`,
`src/services/competition-registration/competition-registration-service.ts` and
`src/types/competition-registration.ts`, and keep this document in sync.

Sign-up (`/register`, creating a user account) is a separate flow and is not affected.

## Flow

1. Admin hosts a competition (exam). The student dashboard (`GET /student/dashboard`) returns it
   as `upcomingExam`.
2. The student clicks **Enroll for Examination** on the dashboard and goes to
   `/app/student/competitions/:examId/register`.
3. The three-step form: Student Details (read-only profile facts plus the parent or guardian),
   Contact Details, Address & Location. It submits **one** request (below).
4. On success the app opens the registration fee checkout (`/app/student/payment`,
   see [registration-payment.md](registration-payment.md)). Once paid, the student sees
   "Payment Successful!" and then "You're Registered!".

## `POST /api/v1/student/exams/{examId}/registrations`

Guard: authenticated Student (`students:read`, scope self). The student is taken from the session
cookie only. No student id is sent.

Request:

```jsonc
{
  "parentGuardianName": "Ravi Rao",
  "email": "kavya@example.com",
  "mobile": "+919876543210", // separators removed, optional leading "+"
  "address": {
    "line": "12 Lake Road",
    "city": "Pune",
    "region": "Maharashtra",
    "postalCode": "411001",
  },
}
```

Response `201` (`200` is also accepted):

```jsonc
{
  "data": {
    "registrationId": "uuid", // "id" is also accepted
    "examId": "uuid",
    "status": "PENDING_PAYMENT", // PENDING_PAYMENT | CONFIRMED | CANCELLED
  },
}
```

The backend decides eligibility and the fee. The browser never computes either.

### Errors (standard error envelope, see README #9)

| Status    | Meaning                                 | What the student sees                                             |
| --------- | --------------------------------------- | ----------------------------------------------------------------- |
| 400 / 422 | Field errors (`fieldErrors[].field`)    | The field is highlighted on its step; backend text is never shown |
| 403       | Competition not open to this student    | "You cannot register for this competition"                        |
| 404       | Exam not found or registration not open | "Registration is not available"                                   |
| 409       | Already registered                      | "You are already registered" with a **Continue to payment** link  |

Field names in `fieldErrors` the frontend maps: `parentGuardianName`, `email`, `mobile`,
`address` / `address.line`, `address.city`, `address.region`, `address.postalCode`.

## Open questions

- Should the contact details and address be written back to the student profile, or stored on the
  registration only? (The frontend assumes the registration only.)
- Does a successful registration change `GET /student/registration-fee` to point at this exam?
  The checkout currently reads that endpoint unchanged.
- Validation limits: the frontend assumes street address ≤ 300, city and region ≤ 80, PIN 3 to 10
  letters, digits, spaces or hyphens.
