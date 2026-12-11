# Public website API (OES-29, OES-31, OES-32)

Read-only, unauthenticated endpoints for the public website, plus the public enquiry form and
its admin follow-up. Full schemas: OpenAPI at `/docs` (tag `public-site`, `contact-requests`).

The organization shown is `PUBLIC_SITE_ORGANIZATION_ID` (defaults to
`AUTH_REGISTRATION_ORGANIZATION_ID`). Until one is set, lists are empty and the fee is `null`.

## Endpoints

| Method and path                                 | Purpose                                                                | Notes                                                                                                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/public/registration-fee`           | `{ data: { amount, currency } \| null }`                               | From the `payments.registration-fee` setting (OES-26). `null` = not published. Validated (non-negative, ≤ 2 decimals, ISO currency) on write and on read |
| `GET /api/v1/public/categories`                 | `{ data: [{ id, name, appliesTo }] }`                                  | Active categories, e.g. `appliesTo: "Grades 5–7, ages 9–14"`                                                                                             |
| `GET /api/v1/public/exam-schedules`             | `{ data: [schedule], meta: { pagination } }`                           | Query: `level` (id or code), `category` (id or code), `status`, `page`, `pageSize` or `limit`. Without `status`, completed exams are omitted             |
| `GET /api/v1/public/eligibility-options`        | `{ data: { grades, examSpecific: false, exams } }`                     | Grades 1–12; exams = published, not completed                                                                                                            |
| `POST /api/v1/public/eligibility-check`         | `{ data: { outcome, category, explanation, nextSteps, canRegister } }` | Body `{ dateOfBirth: "YYYY-MM-DD", gradeId: "5", examId?: uuid \| null }`. Rate limited                                                                  |
| `POST /api/v1/contact-requests`                 | `201 { success: true, data: { reference_no } }`                        | Body as OES-32 (snake_case). CAPTCHA verified server-side. Rate limited. ADR 0006                                                                        |
| `GET /api/v1/admin/contact-requests`            | Paginated enquiries                                                    | `contact-requests:read` (Portal / Organization Admin). Query: `status`, `topic`, `channel`, `page`, `pageSize` or `limit`                                |
| `GET /api/v1/admin/contact-requests/:id`        | One enquiry                                                            | `contact-requests:read`                                                                                                                                  |
| `PUT /api/v1/admin/contact-requests/:id/status` | `{ status: "IN_PROGRESS" \| "CLOSED" }`                                | `contact-requests:manage`; audited; same status → 409                                                                                                    |

A schedule is `{ id, name, published: true, level: { id, name }, categories: [{ id, name }],
examStartsAt, examEndsAt, registrationOpensAt, registrationClosesAt, timeZone, status,
canRegister }` with `status` one of `upcoming`, `registration-open`, `registration-closed`,
`completed`, computed on the server from the exam dates (an admin-`CLOSED` exam shows
`registration-closed`). Drafts and unscheduled exams are never returned.

Eligibility: age is computed from the date of birth on the age cut-off date (System Settings
`registration.age-cutoff-date`), or on today's date in `PUBLIC_SITE_TIME_ZONE` when none is set,
and matched with the same rules registration uses (`student_categories`, lowest `priority` wins).
`no-category` when nothing matches or several categories tie (never guessed); `not-eligible`
when the age is outside 4–18 or the chosen exam is for another category. Future dates, invalid
dates, unsupported grades and non-public exams are 400 `VALIDATION_FAILED`.

## Wiring the built frontend

`oes-frontend/src/services/endpoints/public-site-endpoints.ts` still has `null` paths. To connect:

```ts
registrationFee: '/public/registration-fee',
categories: '/public/categories',
examSchedules: '/public/exam-schedules',
eligibilityOptions: '/public/eligibility-options',
eligibilityCheck: '/public/eligibility-check',
contactRequests: '/contact-requests', // already set
```

The field names match `public-exam-parsers.ts`. The parsers currently read the payload root; the
backend wraps it in `data` (ADR 0001), so read `payload.data` first, as the registration parsers
do. `mapRegistrationFee` / `mapCategories` can read `data` directly.

## Configuration

| Variable                                           | Default                             | Meaning                                                                                                                                                           |
| -------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_SITE_ORGANIZATION_ID`                      | `AUTH_REGISTRATION_ORGANIZATION_ID` | Organization shown publicly                                                                                                                                       |
| `PUBLIC_SITE_TIME_ZONE`                            | `Asia/Kolkata`                      | Published time zone and eligibility "today"                                                                                                                       |
| `PUBLIC_ELIGIBILITY_RATE_LIMIT_MAX` / `_WINDOW_MS` | 30 per 10 min                       | Per IP                                                                                                                                                            |
| `CAPTCHA_PROVIDER`                                 | `mock`                              | `turnstile`, `hcaptcha`, `recaptcha` (must match the frontend widget). `mock` is refused in staging and production; it accepts only the token `mock-captcha-pass` |
| `CAPTCHA_SECRET_KEY`                               |                                     | Required for a real provider (Secrets Manager)                                                                                                                    |
| `CONTACT_NOTIFY_EMAILS`                            | (none)                              | Comma-separated recipients of new-enquiry emails                                                                                                                  |
| `CONTACT_RATE_LIMIT_MAX` / `_WINDOW_MS`            | 5 per 10 min                        | Per IP                                                                                                                                                            |

Set the fee (Organization Admin): `POST /api/v1/system-settings` with
`{ "scope": "ORGANIZATION", "key": "payments.registration-fee", "value": { "amount": 499, "currency": "INR" } }`.
