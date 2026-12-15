# Project context: Online Examination System (OES)

A short orientation for anyone (people or AI agents) starting work in this repository. The full
references are [oes-frontend/README.md](oes-frontend/README.md) and
[oes-backend/README.md](oes-backend/README.md) (plus [oes-backend/docs/](oes-backend/docs/)). This
file is the map and the rules you must not break. The READMEs cover the details.

## What this is

OES is a single platform for a central organization, its schools, and every user role (Student,
School Admin, Portal Admin, Organization Admin).

**Current state (foundations as of 2026-12-02; later modules listed below, last updated 2026-12-12):** the repository holds two **foundations** and no business
modules (no exams, question banks, results, and so on).

- **Frontend (`oes-frontend/`):** project setup, design system, component library, layouts,
  routing, access control, API layer, session scaffolding, global notifications, and the public
  website (landing page, exam calendar, eligibility checker, contact / enquiry form).
- **Backend (`oes-backend/`):** configuration, PostgreSQL connectivity and migrations, API,
  security, error, logging and audit standards, integration ports with mock adapters, health
  checks, tests, Docker setup and CD. Modules with routes: `auth`, `public-site`,
  `contact-requests` (public + admin), `system-settings`. Service-only: `organizations`,
  `schools`, `student-categories`, `exams` (management screens come later).

**First connected feature: student self-registration (OES-33).** The backend `auth` module serves
`GET /api/v1/auth/registration-options` and `POST /api/v1/auth/register`, and the frontend
`registration` feature calls them from `/register`. Login and sessions do not exist yet, so a
registered student cannot sign in. Everything else the frontend calls is still unserved; see
"Frontend and backend: gaps to close" below.

- Student categories & exam age config (epic 52): `/api/v1/admin/student-categories` and `/api/v1/admin/exams` (R20-R22); see `oes-backend/docs/student-categories-api.md`.
- Bulk question import (epic 55): `/api/v1/admin/question-imports`; see `oes-backend/docs/question-import-api.md`.
- Exam templates (Portal Admin): `/api/v1/admin/exam-templates`; see `oes-backend/docs/exam-templates-api.md` and ADR 0020.
- Student result view (2026-12-12): published result with section comparison, qualification and next steps, PDF download and Level 1 re-attempt eligibility; unpublished results are 409 `RESULT_NOT_PUBLISHED`. See `oes-backend/docs/student-result-api.md`; frontend `features/student-exam-result/`.
- Certificates and scorecards (2026-12-12): scorecard PDF per attempt (`/student/exam-attempts/:id/scorecard`), automatic certificates from published results (participation, Level 1/2 qualified, Level 3 winner/merit), public verification at `/verify/:certificateNumber` (QR on the PDF), versioned admin templates and admin list/detail/regenerate/revoke. PDFs are served only through short-lived HMAC-signed links (`/api/v1/certificates/files/:token`); 410 means ask for a new link. Migration `202612180001_certificates`; see `oes-backend/docs/certificates-api.md` (thresholds and exam cycle "to confirm"); frontend `features/certificates/` (`/app/student/certificates`, `/app/certificates`).
- Leaderboard (2026-12-14): immutable, versioned ranking snapshots per organization + exam cycle + level, calculated and published by admins (`/api/v1/admin/exams/:examId/leaderboard/{rules,calculate,status,publish}`), with ranking rules per level (TOTAL_SCORE, PERCENTAGE, SECTION_SCORE, TIME_TAKEN, SUBMISSION_TIME; final tie-break on student id). Students read `/api/v1/student/leaderboard` (scope OVERALL/LEVEL/SCHOOL/CATEGORY/REGION, filters, pagination, own position; 409 `LEADERBOARD_NOT_PUBLISHED` before publication) and `/student/leaderboard/options`. Names are masked server-side per the `leaderboard.privacy` setting (default MASKED, school shown). Pages are cached per snapshot and filter; per-account rate limit `LEADERBOARD_RATE_LIMIT_*`. Migration `202612200001_leaderboard`; see `oes-backend/docs/leaderboard-api.md` ("To confirm" list); frontend `features/leaderboard/` (`/app/student/leaderboard`, `/app/admin/exams/:examId/leaderboard[/rules]`).
- Result review and publication (2026-12-14): admins review evaluated results and proctoring flags per exam (`/api/v1/admin/exams/:examId/results/{review-summary,review,review/options,publication-readiness,publish,publication-schedule,publication-status}`, `/admin/exam-attempts/:attemptId/{result-review,review}`), record append-only APPROVE / WITHHOLD / DISQUALIFY decisions (reason required except approve), then publish all or selected categories now or on a schedule. Publications are versioned and idempotent, update the leaderboard, notify students (in-app + EXAM_RESULT email) and are audited. `POST …/results/publish` moved here from exam-evaluation; a refusal is 409 `PUBLISH_VALIDATION_FAILED`. Migration `202612220001_result_review_publication`; see `oes-backend/docs/result-review-api.md` ("To confirm" list); frontend `features/result-review/` (`/app/admin/exams/:examId/results/{review,publish}`, `/app/admin/exam-attempts/:attemptId/review`).
- My Exams (2026-12-14): the student's upcoming and past exams on one page. `GET /api/v1/student/exams/my-exams` (`tab=upcoming|past`, `page`, `limit` ≤ 20, `level`, `examCycle`, `q`; both lists without `tab`) returns server-decided card states: upcoming `status`/`canStart`/`action` come from the same checks `POST /start` runs, past scores only for PUBLISHED results (withheld reads PENDING). `GET /student/exams/:examId/calendar` serves an RFC 5545 `.ics` (stable UID per exam and student; 404 when not the student's, 409 `EXAM_NOT_UPCOMING`). `POST /start` accepts an optional `clientRequestId` (audit only). No migration (existing indexes). See `oes-backend/docs/my-exams-api.md` ("To confirm" list); frontend `features/my-exams/` (`/app/student/my-exams`, sidebar "My Exams"; Start opens the exam start page, Continue resumes via `POST /start`, View Result and Download Scorecard reuse OES-78/79).

**Login (OES-35).** `POST /api/v1/auth/login` (email, mobile or username + password, optional
"Remember me"), `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`. The session is an opaque token
in the HttpOnly `oes_session` cookie, stored hashed in `auth_sessions`; every request re-reads
roles and permissions from `user_roles` / `role_permissions`. The frontend's `/login` signs in and
`/app/dashboard` opens the role's dashboard (`/app/student`, `/app/school-admin`,
`/app/portal-admin`, `/app/organization-admin`). Admin accounts are created with
`npm run auth:create-user` in `oes-backend` (there is no admin screen yet).

**Contact verification (OES-34).** After registering, the student lands on `/register/verify` and
verifies email and mobile with 6-digit codes (`send-otp`, `resend-otp`, `verify-otp`,
`verification-status` under `/api/v1/auth`). These endpoints identify the student by the signed,
HttpOnly `oes_registration` cookie set by `register`, never by an id in the request. Future login
and payment routes must add the `requireVerifiedContacts` guard from `modules/auth`. Locally, the
mock email/SMS adapters keep messages in memory: read the code at
`http://localhost:8080/__dev/outbox` (only when `APP_ENV=local`).

**Platform foundation, RBAC and public site backend (OES-1, data model epic, RBAC story, OES-29/31/32),
2026-12-02.** Organizations table, permission matrix for all roles with data scopes, audited
403s, system settings API, durable audit trail, CD to AWS (ADRs in `oes-backend/docs/adr/`).
Public endpoints: `/api/v1/public/{registration-fee,categories,exam-schedules,eligibility-options,eligibility-check}`
and `POST /api/v1/contact-requests` (CAPTCHA, email notification); admin follow-up under
`/api/v1/admin/contact-requests`. The frontend's public-site endpoint paths are still `null`;
wiring notes are in `oes-backend/docs/public-site-api.md`.

**Password recovery and change (R3, R4, R5).** `POST /api/v1/auth/forgot-password` (email link or SMS
code, always the same 202), `POST /api/v1/auth/reset-password` (link token or mobile + code, plus the
new password; ends every session), `PUT /api/v1/auth/change-password` (signed in; ends other
sessions). Frontend pages: `/forgot-password`, `/reset-password?token=…`, `/reset-password/code`.
Locally, read the link or code at `/__dev/outbox`. Decisions are in
`oes-backend/docs/decisions-and-open-questions.md`.

**Portal Admin dashboard (2026-12-03).** Backend module `admin-dashboard`:
`GET /api/v1/admin/dashboard/{overview,students,registrations,payments,exams,proctoring}`
(permission `portal-admin-dashboard:view`, organization-scoped, `?from&to` on registrations and
payments; rules in `oes-backend/docs/admin-dashboard-api.md`, ADR 0007). Frontend:
`/app/portal-admin` renders `features/dashboards/portal-admin/` (one query per widget, period in
the URL). Bulk uploads and system alerts do not exist yet and show "Not available yet";
drill-down listing pages other than schools are not built, so those `drill-down.ts` paths are
`null`.

**School Admin dashboard (2026-12-04).** Backend module `school-admin-dashboard`:
`GET /api/v1/school-admin/dashboard/{overview,students,payments,exams,performance,top-performers,ranking}`
(permission `school-admin-dashboard:view`, School Admins only; ADR 0012 proposed,
`oes-backend/docs/school-admin-dashboard-api.md`). The school comes only from the session
(`tenant.schoolId`); every query filters by organization and school, a `schoolId` parameter is a
400, and the ranking returns only the caller's rank plus organization-wide aggregates. Default
period: last 365 days. Calculation rules marked "to confirm" in the API doc need business
sign-off. Frontend: `/app/school-admin` renders `features/dashboards/school-admin/` (filters in
the URL, one query per widget, manual refresh). Bulk uploads show "Not available yet" (no table);
School Admin drill-down pages do not exist, so `school-admin/drill-down.ts` paths are `null`.

**School results and reports (2026-12-04).** Backend module `school-results`
(`/api/v1/school-admin/results`: `/`, `/options`, `/qualified-students`, `/section-performance`,
`/exports`, `/exports/:id`, `/exports/:id/download`; needs `results:read` + `reports:read` and a
school scope; ADR 0014 proposed, `oes-backend/docs/school-results-api.md`). The school comes only
from the session. Unpublished results show PENDING without marks. The overall average is hidden
when fewer than 5 results come from other schools. XLSX/PDF exports are background jobs (table
`school_report_exports`, row limits, 3 attempts, files expire after 24 h). Rules marked "to
confirm" need sign-off. Frontend: `/app/school/results` renders `features/school-results/`
(sidebar "Results and reports"; filters and section in the URL; the export list polls while a job runs).

**School student registration and bulk uploads (2026-12-04).** Backend modules
`school-students` (`/api/v1/school-admin/students`: options, category preview, list, register,
detail, correct, deactivate/reactivate, re-send activation; plus the student's own
`/api/v1/student/guardian-consent`) and `school-bulk-uploads` (`/api/v1/school-admin/bulk-uploads`:
options, template, history, upload + preview, rows, commit, cancel, reports). ADR 0013 proposed;
`oes-backend/docs/school-students-api.md` and `school-bulk-uploads-api.md`. The school comes only
from the session. Single and bulk registration share `studentFieldsSchema`; students start
`PENDING_PAYMENT` and activate through `account_invitations` (the accept endpoint now also takes
`PENDING_PAYMENT`); under-18s give guardian consent at first sign-in. Bulk uploads validate into a
preview, are confirmed, then registered row by row by a background job. Modules declare jobs via
`AppModule.jobs`; `server.ts` runs them with `PollingWorker` when `JOBS_ENABLED`. Migrations
`202612040001`–`0002`. Rules marked "to confirm" need sign-off.

**Organization revenue dashboard (2026-12-04).** Backend module `organization-revenue`
(`/api/v1/organization-admin/revenue/{options,summary,trends,by-school,by-category,by-payment-mode,payment-status,discounts,transactions,reconciliation}`;
Organization Admins only; ADR 0016 proposed, `oes-backend/docs/organization-revenue-api.md`).
Built from `payments` and `payment_transactions` only: taxes, discounts/coupons, offline and
school-sponsored payments, reversals, exam cycles and gateway reconciliation have no data and are
returned as `available: false` with a reason, never zero. One currency per request; refunds are
dated by their refund transaction. The transaction list is audited. Formulas marked "to confirm"
need finance sign-off. Frontend: `/app/organization-admin/revenue` renders
`features/organization-revenue/` (nav "Revenue"; filters and table state in the URL).

**Financial reports export (2026-12-04).** Backend module `financial-reports`
(`/api/v1/organization-admin/financial-reports/{options,transactions,school-summary,exports}`;
Organization Admins with `payments:read` + `reports:read`; ADR 0018 proposed,
`oes-backend/docs/financial-reports-api.md`). Reuses the revenue module's filters and formulas.
Transaction report and school-wise _payment_ summary (not invoices: no invoice, tax or settlement
data, columns flagged unavailable). XLSX/CSV/PDF built by the `financial-report-exports`
background job from `financial_report_exports` (SKIP LOCKED, row limits, 7-day retention,
formula-injection guard, audited). Scheduled reports not built. Frontend:
`/app/organization-admin/financial-reports` (`features/financial-reports/`, nav "Financial reports").

**School management (2026-12-03).** Backend module `school-management` (no tables of its own):
`/api/v1/schools` list/export/options/code-suggestion/code-availability/logos/create/read/
update/deactivate/activate and `/{id}/admins` (+ `/{userId}/invitation` re-send), plus public
`POST /api/v1/auth/invitations/accept` (permission `schools:manage`, organization-scoped; ADR
0008, `oes-backend/docs/school-management-api.md`, migration `202612030001_school_onboarding`).
Onboarding is separate requests (school, then School Admin + emailed invitation, then re-send);
a deactivated school's School Admins lose access, students keep theirs. Frontend:
`features/schools/` (`/app/schools`, `/new`, `/:schoolId`, `/:schoolId/edit`, sidebar "Schools")
and `features/authentication/pages/AcceptInvitationPage.tsx` (`/accept-invitation`).

**School Admin management (2026-12-03).** Module `school-admin-management` (HTTP only; accounts in
auth): `/api/v1/school-admins` list/create/read/update/deactivate/reactivate/password-reset/
invitation/history (`schools:manage`, ADR 0009, `oes-backend/docs/school-admin-management-api.md`).
`access` and `allowedActions` are decided by the backend; resets reuse the normal email reset
flow. Frontend: `features/school-admins/` (`/app/school-admins`, sidebar "School Admins").

**Student management (2026-12-03).** Module `student-management`: `/api/v1/admin/students`
(search, options, details + payments/attempts/results/proctoring/history sections, corrections
with category recalculation, deactivate/reactivate, merge preview/merge, change requests) and
`/api/v1/student/profile-change-requests` (ADR 0010, `oes-backend/docs/student-management-api.md`,
migration `202612030002_student_management`). Frontend: `features/students/` (`/app/students`,
`/merge`, `/change-requests`, `/:studentId`, `/:studentId/edit`; sidebar "Students"); the
dashboard's student numbers link to the list. Student-side change-request form not built yet.

**System Settings (2026-12-03).** `system-settings` module gained a typed catalog
(`setting-catalog.ts`) and `/api/v1/admin/settings` (GET, PUT all-or-nothing, POST /validate, GET
/history) plus public `/api/v1/maintenance/banner` (permissions `configuration:read|manage`, ADR
0011, `oes-backend/docs/configuration-api.md`, migration `202612030003_configuration_service`).
OTP validity, lockout limits, the enquiry alert switch and the banner are read at runtime;
practice, re-attempt and proctoring settings are stored with `inEffect: false`. Frontend:
`features/system-settings/` (`/app/settings`) and `layouts/shared/MaintenanceBanner.tsx`.

**Session management (ADR 0007, proposed), 2026-12-03.** The session now carries two opaque
HttpOnly tokens: a 15-minute access token (`oes_session`) and a refresh token (`oes_refresh`,
`SameSite=Strict`, sent only to `/api/v1/auth`). Both are stored as hashes in `auth_sessions`
and rotate on refresh, and replay of a rotated refresh token revokes the session. No endpoint
was added: `GET /auth/me` renews an expired access token, logout revokes by either cookie, and
change-password rotates this session's tokens and ends the others. Admin sessions time out
after 15 idle minutes (`AUTH_ADMIN_IDLE_TIMEOUT_MINUTES`, per-organization setting
`auth.session-policy`). The server enforces this, and the app warns 60 s before and signs out.
A student's exam in progress holds the session open until the attempt deadline plus 2 minutes.
Frontend: a single-flight refresh in `auth-interceptor.ts`, `useLogout` (all tabs, honest about
an unconfirmed server sign-out), `SessionTimeoutGuard` in the admin shell, and the Account
security page at `/app/account/security`. Migration: `202612030001_add_session_refresh_tokens`.

**Figma-aligned frontend redesign (2026-12-07).** Three frontend passes restyled existing screens
to the Figma designs, using new tokens in `tokens.css` and no new backend routes:

- _Public site, auth, header and footer:_ the landing page is now built from
  `features/public-site/components/` sections (hero, challenge stages and stats, how it works,
  leaderboard preview, offer banner, final CTA) with copy in `content/challenge-content.ts`. The
  auth pages (login, forgot/reset password, reset with code, accept invitation) share a two-panel
  `AuthLayout` with `AuthHeroPanel`, `AuthPageHeader` and `OtpCodeField`. Illustrations are in
  `src/assets/illustrations/`.
- _Student dashboard:_ `features/dashboards/student/` is now section based (`sections/`:
  welcome header, competition hero, challenge, practice, journey, final banner; copy in
  `content/dashboard-content.ts`). The old card widgets (level, practice, registration, result,
  upcoming exam) were removed. A shared `SupportCard` is in `components/common/`.
- _Competition registration (new feature):_ `features/competition-registration/` serves
  `/app/student/competitions/:examId/register`, a three-step enrollment form (student details,
  contact details, address) opened from the dashboard's "Enroll for Examination". It then opens
  the registration fee checkout; `features/payments/` was restyled with "Payment Successful!" and
  "You're Registered!" screens. **The contract is proposed by the frontend and not served yet:**
  `POST /api/v1/student/exams/{examId}/registrations`
  (`oes-frontend/docs/api-contracts/competition-registration.md`, README "Pending API contracts"
  #25; the backend has the `exam_registrations` table but no student endpoint).

Backend: the `student-dashboard` module no longer declares the `exam_attempts` table in its own
`student-dashboard.tables.ts` (build fix).

**Pre-exam identity verification (proctoring epic, sub-ticket 1), 2026-12-12.** Backend module
`exam-identity`: `GET /api/v1/student/exams/:examId/identity-verification` plus
`POST …/selfie` and `POST …/id-card` (student; base64 images, idempotent per `submissionId`).
The selfie is compared with the registered profile photo through the new `faceMatch`
integration port (**mock only: it does not inspect images**), the threshold and the
mismatch / missing-photo / service-unavailable policies come from the setting
`exams.identity-verification` (default: required when the exam is proctored, never blocking,
flagged for review). `POST /start` now refuses (403 `EXAM_NOT_ELIGIBLE`, field
`IDENTITY_VERIFICATION` / `ID_CARD`) until the gate passes and links the evidence to the new
attempt. Migration `202612170001` (`exam_identity_verifications`, `exam_identity_evidence`);
contract in `oes-backend/docs/exam-identity-verification-api.md`. Frontend: an "Identity
verification" card on the exam start page (`features/student-exam-start/identity/`: camera
capture with review and retake, server status, optional ID card), and Start Exam also waits for
the server's identity gate. Reviewer endpoints and screens are not built yet.

**Browser activity monitoring (proctoring epic, sub-ticket 2), 2026-12-12.** `POST
/student/exam-attempts/:id/proctor-events` gains the types `RIGHT_CLICK`, `KEYBOARD_SHORTCUT`,
`WINDOW_RESIZE`, `PAGE_RELOAD` and `MULTIPLE_DISPLAYS` (metadata checked per type), an optional
client `eventId` (stored once per attempt, so retries are safe) and the raw client time
(`client_occurred_at`; `created_at` is the receipt time). Right-click and keyboard shortcuts now
count as violations; resize, reload and a second display are review signals only. The response
and the attempt payload carry the server's violation count and the captured policy. Migration
`202612180001`; contract in `oes-backend/docs/exam-runner-api.md`. Frontend:
`features/student-exam-runner/proctor-monitor.ts` (shortcut rules, reload and display
detection, a retrying event buffer) used by `use-proctoring.ts`, plus a warning alert in the
runner showing the server's "Violation X of Y". There is no review or retrieval endpoint yet: it
belongs to the admin review console.

**Webcam snapshots and face/audio detection (proctoring epic, sub-ticket 3), 2026-12-12.** New
backend module `exam-monitoring`: `GET /student/exam-attempts/:id/monitoring` (the effective
config), `POST /student/exam-attempts/:id/snapshots` (idempotent on the client `snapshotId`,
capped per attempt), and the reviewer routes `GET /proctor/exam-attempts/:id/evidence` and
`.../snapshots/:snapshotId/image` (`proctoring:read`, tenant-checked, audited). The setting
`exams.webcam-monitoring` tunes interval, image size and quality, face-match cadence and
threshold, optional audio and the snapshot cap. The server analyses each snapshot through the
`faceAnalysis` and `faceMatch` integration ports. Both are mock adapters only, so real
detection needs a provider. `NO_FACE` and `MULTIPLE_FACES` are recorded as violations;
`FACE_TURNED_AWAY`, `FACE_MISMATCH` and `AUDIO_ACTIVITY` are review signals with a confidence.
An hourly `proctoring-retention` job purges expired images and events. Migration
`202612190001`; contract in `oes-backend/docs/exam-monitoring-api.md`. Frontend:
`features/student-exam-runner/webcam/` (camera and microphone access, a capture scheduler that
adapts to bandwidth, a bounded upload queue with retries, an on-device face count where the
browser supports it, and `WebcamPanel` in the runner).

**Proctoring event log (proctoring epic, sub-ticket 4), 2026-12-12.** `POST
/student/exam-attempts/:id/proctor-events/batch` takes up to 50 events in one transaction. Each
event comes back STORED, DUPLICATE, DROPPED or REJECTED. Events buffered offline are accepted for
24 hours after the attempt ended, for review only. Each event now records the student, question
and section, the browser's snapshot id (`snapshotRef`), its source, IP, user agent, correlation id
and device details. Severity stays server-assigned. A trigger makes `proctoring_events`
append-only: only the retention job may delete, in a transaction that sets
`oes.proctoring_purge`. The new setting `proctoring.retention` (`eventDays`, `snapshotDays`,
default 90) replaces the old constant. Reviewers get `GET /proctor/exam-attempts/:id/events`
(filters, cursor paging) and `.../events/:eventId`, both audited. Migration `202612200001`;
contract and capacity notes in `oes-backend/docs/proctoring-events-api.md`; load-test script
`oes-backend/scripts/load/proctor-events-load.mjs` (not yet run against staging). Frontend:
`features/student-exam-runner/proctor-outbox.ts` (a per-attempt outbox in localStorage, shared by
tabs, sent in batches and replayed after reload or reconnection), used by `use-proctoring.ts`,
plus `deviceInfo()`; `captureNow` returns the snapshot id that a violation event links to.
Network disconnect/reconnect events still use the single-event route.

**Proctoring violation rules (proctoring epic, sub-ticket 5), 2026-12-14.** A template version
can carry `violationRules` (instead of the simple `proctoringPolicy`): event weights, an initial
integrity score of 100, and thresholds on event count, violation count or score that trigger
WARN, FINAL_WARNING, FLAG_FOR_REVIEW, PAUSE or AUTO_SUBMIT. Only Portal Admins may set or change
them (FORBIDDEN otherwise); rules are frozen onto the attempt at start, so later template
versions never affect it. `rule-engine.ts` (exam-runner) evaluates each stored event in the
recording transaction; every firing is written to the append-only
`proctoring_rule_evaluations` table, unique per (attempt, threshold), so replayed, duplicate or
concurrent events never fire an action twice. A paused attempt refuses answers and submit with
`ATTEMPT_PAUSED`, its clock is frozen, and an Org/Portal Admin resumes it from
`POST /proctor/exam-attempts/:id/resume-paused` (time is given back). Reviewers get the review
queue (`GET /proctor/exam-attempts`) and `GET .../:id/integrity` (audited). Migration
`202612210001`; contract in `oes-backend/docs/proctoring-rules-api.md`. Frontend:
`ViolationRulesCard` in the template editor (preset: 3 tab switches give a final warning, 5
auto-submit), the runner's rule notices and `PausedOverlay`, and the new `proctoring-review`
feature (`/app/proctoring/review`).

## Repository layout

```
Online_Exam_System/
├── context.md      This file
├── oes-frontend/   The React app; run its npm commands from here
└── oes-backend/    The Express API; run its npm commands from here
```

There is no root `package.json`. Each project is installed, verified, and run on its own.

## Frontend tech stack

| Concern      | Choice                                                           |
| ------------ | ---------------------------------------------------------------- |
| Build        | Vite 8, dev server on port 5173 (`strictPort`)                   |
| UI           | React 19, TypeScript 6 (`strict`, `noUncheckedIndexedAccess`)    |
| Styling      | CSS Modules + CSS custom properties from `src/styles/tokens.css` |
| Routing      | React Router 7 data router (`createBrowserRouter`), lazy pages   |
| Server state | Axios + TanStack React Query 5                                   |
| Client state | Redux Toolkit 2 (session, notifications, shell UI only)          |
| Forms        | Custom `useForm` hook + `utils/validators.ts` (no form library)  |
| Icons        | `lucide-react` only                                              |
| Quality      | ESLint (zero warnings), Stylelint, Prettier, Vitest + jsdom      |

Node.js 22.12+ is required. The `@/` import alias points to `oes-frontend/src`.

## Backend tech stack

The backend stack is **proposed and pending approval** by the architecture / tech lead
(`oes-backend/docs/decisions-and-open-questions.md`). Treat it as built, but not as final.

| Concern      | Choice                                                                    |
| ------------ | ------------------------------------------------------------------------- |
| Runtime      | Node.js 22, TypeScript 6 (`strict`, ESM; relative imports end in `.js`)   |
| Framework    | Express 5 (schema-first `ApiRouter`), port 8080                           |
| Database     | PostgreSQL 17 through Kysely + `pg` (no ORM), Kysely migrator             |
| Validation   | zod 4 via `ApiRouter` (requests, responses, and env)                      |
| API docs     | OpenAPI 3.1 generated from route schemas, UI at `/docs`                   |
| Security     | `helmet`, `cors`, `express-rate-limit`, `cookie-parser`; `crypto.scrypt`  |
| Logging      | pino JSON with `correlationId`, redaction, separate audit service         |
| Integrations | Ports for email, SMS, storage, payments, identity; **mock adapters only** |
| Quality      | ESLint (zero warnings), Prettier, Vitest with `app.inject`                |

## Running the frontend

```bash
cd oes-frontend
npm ci
cp .env.example .env.local     # VITE_API_BASE_URL is required; the app throws without it
npm run dev                    # http://localhost:5173
npm run verify                 # typecheck + lint + lint:css + format:check + test
```

No backend is needed to look around. In development, the login page has a **"Preview admin
layout"** button that starts an in-memory session (`DevSessionPreview.tsx`). It is stripped from
production builds.

Run tests with `npm test`, not `npx vitest`. The wrapper `scripts/vitest.mjs` fixes a Windows
drive-letter casing bug that otherwise breaks every suite.

## Running the backend

```bash
cd oes-backend
npm ci
cp .env.example .env           # then set DATABASE_URL and COOKIE_SECRET (32+ random characters)
docker compose up -d           # optional: local PostgreSQL 17 with oes_dev and oes_test
npm run db:migrate
npm run dev                    # http://localhost:8080, OpenAPI UI at /docs
npm run verify                 # typecheck + lint + format:check + test + build
```

With the bundled compose file, use
`DATABASE_URL=postgres://oes:oes_local_only@localhost:5432/oes_dev`. The process refuses to start
when configuration is invalid (it names the variables, never their values) or when the database
stays unreachable. Tests that need a real database run only when `TEST_DATABASE_URL` is set.

`oes-backend/.env` is git-ignored. Staging and production read variables from the platform's
secret store, never from a `.env` file.

## How the frontend is wired

```
main.tsx
 └─ AppProviders   Redux → React Query → ThemeProvider → SessionBootstrap → ToastViewport
     └─ App        RouterProvider(router)
```

- **`app/providers/app-services.ts`** connects the API layer to the store: it creates the
  `queryClient` (a global error goes to a toast) and installs the auth and logging interceptors. A 401
  while signed in marks the session as expired, clears the cache, and shows one warning toast.
- **`app/routes/router.tsx`** has three branches: Public (`PublicLayout`), Guest (`GuestOnly` +
  `AuthLayout`, login), and Private (`RequireAuth` + `AdminLayout` under `/app`). Feature routes
  are spread into the private branch from `FEATURE_MODULES`.
- **`app/routes/feature-registry.ts`** is where feature modules are registered. It is currently
  empty. The sidebar is built from `CORE_NAVIGATION` (Dashboard) plus each feature's `navigation`.
- **Access control** has one engine, `hasAccess(user, { anyRole?, allPermissions? })` in
  `utils/access-control.ts`. Everything else uses it: `<RequireAccess>`, `<Can>`, `useAccess()`,
  and nav filtering. Frontend checks are for usability only. The backend must authorize every
  request itself.

## How the backend is wired

```
server.ts   config → logger → database → integrations → audit → buildApp(deps) → listen
 └─ app.ts  buildApp(deps): Express app, middleware, routes (tests build the same app)

request → middleware (request context → HTTPS → headers → CORS → CSRF origin check → rate limit)
        → routes/ (/health/*, /api/v1/<module>)
        → modules/<m>/<m>.controller.ts   HTTP only: schemas, guards, DTO mapping
        → modules/<m>/<m>.service.ts      business rules, transactions, audit
        → modules/<m>/<m>.repository.ts   data access only, tenant-scoped queries
```

- **Routes:** business endpoints are `/api/v1/<kebab-plural>`. Health endpoints are unversioned and
  sit outside the API prefix.
- **Envelopes:** success is `{ data, meta? }`. Errors are
  `{ error: { code, message, correlationId, details? } }`. Pagination is `?page&pageSize` (at most 100) with `?sort=-createdAt`.
- **Auth and RBAC:** routes are denied by default. `requireAuth` / `requireAccess` resolve the
  principal from the session cookie (roles and permissions re-read from the database on every
  request) and check the permission matrix (`modules/auth/permission-matrix.ts`, documented in
  `oes-backend/docs/rbac.md`). `requireScope` checks client-supplied `schoolId` / `studentId`
  against the role's data scope (organization / school / self). Every 403 is audited as
  `auth.access.denied`. Visitor = no session; only `// PUBLIC:` routes.
- **Tenancy:** one organization has many schools. Rows carry `organization_id` (FK to
  `organizations`) and `school_id`. Services enforce tenant scope; a resource loaded by id from
  another tenant returns 404, a client-supplied out-of-scope school/student id returns 403.
- **Database:** the full data model is migrated (OES-1 + data model epic): organizations,
  schools, users/roles/permissions, students and categories, exam levels, exams, questions,
  registrations, attempts, answers, results, payments and transactions, study materials,
  proctoring snapshots/events, system settings, contact requests and the append-only
  `audit_events`. Map and rules: `oes-backend/docs/data-model.md`. Only some tables have modules
  and routes yet. `npm run db:seed` adds a fictional demo organization, schools and categories
  for local/development only.
- **Configuration:** environment variables per environment (`deploy/environments/*.env` +
  AWS Secrets Manager); runtime business settings in `system_settings`
  (`/api/v1/system-settings`, Organization Admin). Deployment: `oes-backend/docs/deployment.md`.

## Frontend rules that matter most

1. **Don't invent API contracts.** Add only endpoints the backend has confirmed. The auth endpoints
   in `services/endpoints/auth-endpoints.ts` are intentionally `null`. Do not build mock APIs that
   look like production integrations. Open items are in README → "Pending API contracts".
2. **Use tokens only in CSS.** Use `var(--token)` from `tokens.css`. Stylelint rejects raw colors
   and raw spacing, font-size, radius, shadow, and z-index values elsewhere.
3. **Keep the dependency direction.** `components/` never imports `services/` or `store/`.
   `services/` never imports `store/`. Features never import other features.
4. **Read config only through `app/configuration/env.ts`.** Never read `import.meta.env` directly.
   Never put secrets in `.env` files, because every `VITE_` variable reaches the browser.
5. **Don't store or log secrets.** Never put tokens or passwords in browser storage. Use `logger`
   (it redacts sensitive keys and writes nothing in production), never `console.log`. Use
   `useNotify`, never `alert`.
6. **Use path constants.** Take paths from `ROUTES` in `app/routes/paths.ts` (or a feature's own
   constants), never string literals.
7. **Follow the code conventions.** Use named exports only. Name component files in PascalCase and
   other files in kebab-case. Name constants in UPPER_SNAKE. No `any`. Keep components under about
   200 lines.
8. **Keep data in the right place.** Server data goes in React Query. Redux is only for global
   client state. Feature slices are injected lazily with `rootReducer.inject(...)`.

## Backend rules that matter most

1. **Keep the layers one-directional.** Controller → service → repository. Controllers never query
   the database. Repositories never hold business rules.
2. **Keep modules isolated.** A module imports only what another module exports from its
   `index.ts`, never its repository or tables.
3. **Guard every route.** Use `requireAuth` or `requireAccess`, or leave a comment that explains why
   the route is public. Every route has zod request and response schemas.
4. **Scope every query to the tenant.** Cross-tenant reads by id return 404; client-supplied
   school/student ids outside the caller's scope return 403 via `requireScope` (ADR 0003).
5. **Read config only through `src/config`.** Nothing else reads `process.env` (lint-enforced).
   Module-specific variables go into `env.schema.ts` under a `<MODULE>_` prefix.
6. **Make outbound calls only through `integrations/http`.** Add providers as ports with adapters.
7. **Use no globals.** Collaborators come from `app.deps`, which tests can replace.
8. **Throw `AppError` for expected failures.** Anything else becomes a generic 500 and is logged in
   full. Never log secrets. Record security-relevant and business-significant actions with
   `app.deps.audit.record(...)`, named `<module>.<entity>.<past-tense-verb>`.
9. **Follow the naming conventions.** Files are kebab-case with a role suffix. Tables and columns
   are snake_case. JSON fields are camelCase. Permissions are `<module>:<action>`.

## Adding a backend module

```bash
cd oes-backend
npm run module:new -- exam-sessions    # scaffolds src/modules/exam-sessions/ and a migration
```

Then register the module in `src/modules/index.ts`, run `npm run db:migrate`, and add
`tests/integration/<module>.test.ts` (happy path, validation, 401, 403, cross-tenant 404). New
permissions go into `modules/auth/permission-matrix.ts` plus a migration. See
`oes-backend/src/modules/README.md`.

## Adding a frontend business module

A new feature touches only `src/features/<name>/` plus two registration points:

1. `src/features/<name>/` with `routes.tsx` (exports a `FeatureModule`), `permissions.ts`,
   `api/<name>-service.ts`, `api/<name>-queries.ts`, `pages/`, `components/`, and `types.ts`.
2. `src/services/endpoints/<name>-endpoints.ts`, re-exported from `services/endpoints/index.ts`.
3. Append the module to `FEATURE_MODULES` in `app/routes/feature-registry.ts`.

See README → "Adding a feature module" for a complete worked example.

## Frontend and backend: gaps to close

Both sides now agree on these points, though the backend's choices still await approval:

- Auth uses HttpOnly access and refresh cookies (`withCredentials: true`, ADR 0007). CSRF
  protection is SameSite plus an origin check. The frontend handles no tokens.
- The role codes are `STUDENT`, `SCHOOL_ADMIN`, `PORTAL_ADMIN`, and `ORGANIZATION_ADMIN`
  (`oes-backend/src/common/constants/roles.ts` must match `oes-frontend/src/constants/roles.ts`).
- Local origins are `http://localhost:5173` (frontend) and `http://localhost:8080/api` (API base),
  with `CORS_ALLOWED_ORIGINS=http://localhost:5173`.

Resolved by OES-33:

- **API version prefix.** `VITE_API_BASE_URL` now includes the version
  (`http://localhost:8080/api/v1`); frontend endpoint paths are relative to it.
- **Response shapes.** Frontend services unwrap `{ data }`, and `normalizeApiError` reads the error
  envelope's `code` and field-level `details` into `ApiError.code` / `ApiError.fieldErrors`.
- **Backend config for registration:** `AUTH_REGISTRATION_ORGANIZATION_ID` (registration returns
  503 while unset), `AUTH_REGISTER_RATE_LIMIT_MAX`, `AUTH_REGISTER_RATE_LIMIT_WINDOW_MS`.

These are still open:

- **Public-site endpoints (frontend side).** The backend now serves them (see the OES-1/public
  site paragraph above). The frontend still has `null` paths in `public-site-endpoints.ts` and
  its parsers read the payload root instead of `data`: set the paths and unwrap `data`
  (`oes-backend/docs/public-site-api.md`). `POST /contact-requests` already works unchanged
  (ADR 0006: the receipt keeps `success: true`).
- **CAPTCHA.** The backend verifies tokens server-side (`CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY`);
  the provider must match `VITE_CAPTCHA_PROVIDER`. Locally, `mock` accepts only the token
  `mock-captcha-pass`.
- **Backend decisions awaiting approval** (11 open in `decisions-and-open-questions.md`; hosting
  is decided: AWS, ADR 0004), including the stack itself, session store (PostgreSQL or Redis), Row-Level Security,
  whether `PORTAL_ADMIN` is platform-wide, MFA and SSO, live integration providers, and data
  retention.

TypeScript is pinned to `~6.0` and ESLint to 9 in both projects, for compatibility with the lint
plugins.

## Where to look

Backend:

| Need                          | File                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------- |
| Full documentation            | `oes-backend/README.md`, `oes-backend/docs/`                                    |
| Decisions and open questions  | `oes-backend/docs/decisions-and-open-questions.md`                              |
| Layers and naming             | `oes-backend/docs/architecture.md`                                              |
| API, database, security rules | `oes-backend/docs/api-conventions.md`, `database-conventions.md`, `security.md` |
| Environment variables         | `oes-backend/.env.example`, `src/config/env.schema.ts`                          |
| Module registry and scaffold  | `oes-backend/src/modules/index.ts`, `templates/module/`                         |
| Auth guards and principal     | `oes-backend/src/middleware/auth.ts`, `src/common/security/`                    |
| Errors and envelopes          | `oes-backend/src/common/errors/app-error.ts`, `src/common/http/`                |
| Migrations                    | `oes-backend/src/database/migrations/`                                          |

Frontend:

| Need                    | File                                                              |
| ----------------------- | ----------------------------------------------------------------- |
| Full documentation      | `oes-frontend/README.md`                                          |
| Feature folder layout   | `oes-frontend/src/features/README.md`                             |
| Design tokens / theming | `oes-frontend/src/styles/tokens.css`, `context/ThemeProvider.tsx` |
| Shared components       | `oes-frontend/src/components/<category>/index.ts`                 |
| HTTP client and errors  | `oes-frontend/src/services/api/`                                  |
| Session and auth state  | `oes-frontend/src/store/slices/auth-slice.ts`, `services/auth/`   |
| Roles                   | `oes-frontend/src/constants/roles.ts`                             |
| Known UI limitations    | README → "Known limitations"                                      |

## Student portal APIs (R18, R8, R9, notifications)

Backend for the student dashboard, profile and notification centre lives in `oes-backend/src/modules/student-dashboard`, `student-profile` and `student-notifications`, matching the contracts in `oes-frontend/docs/api-contracts/`. See `oes-backend/docs/student-portal-api.md` for rules, decisions to confirm and the (still unmeasured) performance target. Notifications are created through `NotificationPublisher`; no event publishes them yet.

## Organization Admin dashboard

`/app/organization-admin` is served by `oes-backend/src/modules/organization-dashboard` (one endpoint per widget under `/api/v1/organization-admin/dashboard/*`, plus the school drill-down `/api/v1/organization-admin/schools/:schoolId/dashboard`). The organization comes only from the session; filter ids are checked against it. Frontend: `oes-frontend/src/features/dashboards/organization-admin/` (filters in the URL, per-widget retry, drill-down page). The exam-cycle filter is reported as unavailable (no cycles in the data model). Rules to confirm, indexes and the no-cache stance: `oes-backend/docs/organization-dashboard-api.md`, ADR 0015.

## Administrator user management

Organization Admins manage Portal Admin and Organization Admin accounts at `/app/organization-admin/admin-users` (`oes-frontend/src/features/admin-users/`), served by `oes-backend/src/modules/admin-user-management` (`/api/v1/admin-users/*`, role ORGANIZATION_ADMIN plus `users:manage`; account logic in `auth/admin-accounts.*`). The organization must always keep one Organization Admin who can sign in: deactivation and role changes take a per-organization advisory lock and answer 409 `LAST_ORGANIZATION_ADMIN`. Email and mobile are editable only until the invitation is accepted. Rules to confirm: `oes-backend/docs/admin-user-management-api.md`, ADR 0017.

## School performance comparison

Organization Admins compare schools at `/app/organization-admin/school-performance` (`oes-frontend/src/features/school-performance/`: rankings by four metrics, a section heatmap for one exam with a plain-table alternative, a 2–10 school comparison, exports, and a school detail page at `…/schools/:schoolId` that keeps the filters). The backend module `oes-backend/src/modules/school-performance` serves `/api/v1/organization-admin/school-performance/*` (role ORGANIZATION_ADMIN plus `organization-admin-dashboard:view`, `results:read` and `reports:read`). It reuses the dashboards' figure: the best published percentage per student and exam. Ranking uses competition ranks, a minimum sample of 5, and leaves out inactive schools. XLSX/CSV exports run as a background job. Sharing freezes a school's report and emails that school's active School Admins a link only; they read it at `/app/school/shared-reports` (`/api/v1/school-admin/shared-performance-reports`). There is no exam-cycle filter. Rules to confirm: `oes-backend/docs/school-performance-api.md`, ADR 0019.

## Student categories (Portal Admin)

`/app/student-categories` (`oes-frontend/src/features/student-categories/`, sidebar "Student categories") is wired to `/admin/student-categories`: list (all statuses, filters q/status/age/grade, `data[]` + `meta.pagination`), create, edit (`PUT /:id`, only changed fields + `expectedUpdatedAt`), activate and deactivate (no delete). A 409 without details is a stale version ("changed by someone else", reload offered). The page also opens one exam by ID to edit its own age range and practice limit (R20 / R22 `/admin/exams/:id`). `createExam` in `services/student-categories/exam-configuration-service.ts` is typed to the full R21 `CreateExam` schema (no screen yet). Contract: `oes-frontend/docs/api-contracts/student-categories.md`.

## Bulk question import (Content Author / Admin)

`/app/question-bank/bulk-import` (`oes-frontend/src/features/question-import/`, sidebar "Question import", needs `questions:read` + `questions:manage`) is wired to `/admin/question-imports` (template, preview, import, error report). Limits mirror the backend (5 MB file, 25 MB image ZIP). There is no Idempotency-Key: an identical file imported again within 24 hours returns the earlier import (`replayed: true`), which the page says; after an unknown result the page still refuses to resend the same file. Contract: `oes-frontend/docs/api-contracts/question-bulk-import.md`.

Imported questions are saved as `PENDING_REVIEW` and cannot be used by templates, the exam runner or `exam_questions` (trigger `enforce_exam_question_approved`) until approved in the question bank (next section). After an import with pending questions the page shows "N questions are pending review" with a "Review now" link (`/app/question-bank?importId=…&reviewStatus=PENDING_REVIEW`). Optional columns `topic` and `exam_level` (code, name or id; alias `exam_level_code`) fill `questions.topic` and `exam_level_id`; an unknown or inactive level fails the row. The import result carries `pendingReviewCount`. A multipart `autoApprove=true` saves rows as `APPROVED`, but only for a caller with `questions:review` and only when the tenant setting `questions.import-auto-approve` (category QUESTIONS, off by default) is on; otherwise 403. The frontend has no auto-approve toggle yet. Backend doc: `oes-backend/docs/question-import-api.md`.

## Question bank review (Portal Admin / Organization Admin)

`/app/question-bank` and `/app/question-bank/:questionId` (`oes-frontend/src/features/question-bank/`, sidebar "Question bank", needs `questions:read`) are served by `oes-backend/src/modules/question-bank` (`/api/v1/admin/questions`: `GET /`, `GET /options`, `GET /:questionId`, `PATCH /:questionId`, `POST /review`). This is the approval path that makes imported questions usable: the `APPROVED` checks in template validation, the runner and the database trigger are unchanged. Approving and rejecting need the new permission `questions:review` (Portal Admin and Organization Admin; migration `202612250001_question_bank_review`, which also adds `reviewed_by`, `reviewed_at`, `review_reason` and a check that a rejection has a reason). Transitions: `PENDING_REVIEW`/`DRAFT` → `APPROVED` or `REJECTED`, `REJECTED` → `APPROVED`; an approved question is never rejected. `POST /review` takes up to 500 ids, needs a reason to reject, and answers per id (`UPDATED` or `SKIPPED` with a reason); each change is audited (`question-bank.question.approved` / `.rejected`). `PATCH` needs `questions:manage` and `expectedUpdatedAt` (409 on a stale value, audit `question-bank.question.updated`); an approved question can only be activated or deactivated (409 `QUESTION_REVIEW_LOCKED`) because exams read the stem and answer key live. The list opens on the pending queue and keeps every filter in the URL (`reviewStatus=ALL` for no status filter; `usableAtLevelId` = no level or that level, as templates count them); reviewers select rows and approve or reject in bulk (reject asks for a reason). The exam template validation panel shows "N matching questions are pending review" with a link to that filtered list. Contract and the "To confirm" list: `oes-backend/docs/question-bank-api.md`.

## Exam templates (Portal Admin)

Portal Admins define the structure of an exam at `/app/exam-templates` (`oes-frontend/src/features/exam-templates/`, sidebar "Exam templates", needs `exams:read` + `exams:manage`): list with search and filters, an editor (basic information, sections, duration and navigation, marking, passing criteria, publication), question bank validation, publish with confirmation, and new versions. It is served by `oes-backend/src/modules/exam-templates` (`/api/v1/admin/exam-templates/*`; migration `202612070004_create_exam_templates`). A template has numbered versions (`exam_template_versions`, one `DRAFT` at a time); only a draft is edited, saving never publishes, and publishing re-runs the question bank check in the same transaction (422 `EXAM_TEMPLATE_NOT_PUBLISHABLE`). A published version is locked by database triggers (409 `EXAM_TEMPLATE_LOCKED`); changes need a new version, which the backend creates as a draft copy. Saves carry `expectedUpdatedAt` (409 on a stale value). Eligible questions are approved, active, in the organization, and match the category and level or have none; a question is never counted for two sections. The frontend shows only what the backend returns: status, version, `allowedActions`, availability counts and the Level 1 default (7 sections of 5 questions, from `/options`). Passing percentage, section minimums and rank/percentile requirements are stored and shown only; nothing applies them during an exam yet, and exams are not linked to a template version. `EXAM_TEMPLATE_ENDPOINTS` entries are typed `… | null`: a `null` path shows "Not available yet" for that action. Contract, rules to confirm and what is not built: `oes-backend/docs/exam-templates-api.md`, `oes-frontend/docs/api-contracts/exam-templates.md`.

`oes-backend/src/modules/index.ts` now registers every module that has routes (the email, SMS/WhatsApp, notification, broadcast and exam-reminder modules were imported but not registered before).

## Email templates and notification history

Portal Admins manage email templates at `/app/email-templates` (`oes-frontend/src/features/email-templates/`: list, create/edit with per-event placeholders, server-rendered preview, test email, activate/deactivate, version history), served by `oes-backend/src/modules/email-templates` (`/api/v1/admin/email-templates/*`, `email-templates:read|manage`). There is one template per organization, event type and language, with numbered versions; only a draft version is edited in place, a save never activates, and activation runs the placeholder check (422 `EMAIL_TEMPLATE_INVALID`). Every email pins the template version it was created with. Administrators read the delivery history at `/app/email-notifications` (`oes-frontend/src/features/email-notifications/`, `/api/v1/admin/email-notifications/*`, `email-notifications:read`); students see only their own emails at `/app/student/email-history` (`/api/v1/student/email-history`, `email-history:read`). `oes-backend/src/modules/email-notifications` owns the queue (`EmailNotificationQueue.enqueue`), the delivery job with retries, and the signed provider callback `/api/v1/webhooks/email/delivery-events`. Broadcasts, exam reminders and the SMS/WhatsApp email fallback are the only producers so far (no other business event enqueues an email yet), and only the mock email provider exists. Contract, rules to confirm and what is not built: `oes-backend/docs/email-notifications-api.md`.

## SMS, WhatsApp and notification preferences

`oes-backend/src/modules/message-notifications` owns SMS and WhatsApp delivery: the queue (`MessageNotificationQueue.enqueue`, which refuses a disabled channel, an invalid phone number, an opted-out student or a missing active template), the delivery job with retries, expiry and email fallback (never for OTP), and the signed provider callback `/api/v1/webhooks/messaging/delivery-events`. Portal Admins use `/app/message-notifications` (dashboard, delivery history and detail with attempts, timeline and a server-side retry; `/api/v1/admin/message-notifications/*`), `/app/sms-templates` (DLT template ID, validation and preview from the server; `/api/v1/admin/sms-templates/*`), `/app/whatsapp-templates` (approval status comes from the provider sync, never from the browser; `/api/v1/admin/whatsapp-templates`) and `/app/notification-channels` (`/api/v1/admin/notification-channels`). Students set their preferences at `/app/student/notification-preferences` and read their own history at `/app/student/notification-history`; mandatory notifications ignore the preferences. Phone numbers and emails are masked by the backend, and provider credentials and OTP values never appear in a response. Only mock SMS and WhatsApp providers exist, and only broadcasts and exam reminders enqueue messages so far (OTP, payment and result events are not wired). Frontend: `oes-frontend/src/features/{message-notifications,sms-templates,whatsapp-templates,notification-channels,notification-preferences}` with `services/messaging`. Contract and rules to confirm: `oes-backend/docs/messaging-api.md`.

## Broadcast announcements and exam reminders

Portal Admins send announcements at `/app/broadcasts` (`oes-frontend/src/features/broadcasts/`: list, create/edit, details with delivery statistics and failed deliveries), served by `oes-backend/src/modules/broadcasts` (`/api/v1/admin/broadcasts/*`, `broadcasts:read|manage`). The audience (ALL, SCHOOL, CATEGORY, LEVEL, COMBINATION) is resolved by the backend only; the preview returns counts, never students, and the form requires a fresh preview whenever the audience or channels change. A broadcast is sent now or scheduled with `scheduledDate` + `scheduledTime` in the organization time zone; a scheduled one can be edited or cancelled until the processor picks it up (`allowedActions`), and a repeated `clientRequestId` never creates a second broadcast. The processor job creates one recipient row per student and channel and hands email and SMS to the existing queues, so preferences, templates and retries apply. Automatic exam reminders (`/app/broadcasts/exam-reminders`, `/api/v1/admin/exam-reminders/settings`) are sent once per registration and interval by the `exam-reminders` job. Contract and rules to confirm: `oes-backend/docs/broadcasts-api.md`.

## Practice tests, payments, exam scheduling and student exam start (2026-12-07 to 2026-12-11)

These modules were added after the sections above. Each has a backend module under `oes-backend/src/modules/` and, where noted, a frontend feature under `oes-frontend/src/features/`; rules to confirm are in the linked docs.

- **Practice tests** (`practice-tests`, frontend `practice-test`): a student starts a practice test from the dashboard. The daily limit is a system setting (default 10 per student). Visitor attempts and practice scoring marks have their own migrations (`202612090003`, `202612090004`).
- **Payments, fees and reconciliation** (`payments`; frontend `fee-configuration`, `payment-management`, `payment-reconciliation`, `payments`): migrations `202612090001_payments_fees_and_reconciliation` and `202612090002_payments_reconcile_permission`.
- **Exam scheduling** (`exam-scheduling`; frontend `exam-scheduling`, `student-exam-events`): ADR 0021, migration `202612090002_exam_scheduling`. Exams link to an exam template version (`202612090001_exam_template_version_link`).
- **Student exam start and eligibility (OES-64/65)** (`exam-attempts`, `connectivity`; frontend `student-exam-start`): the student reads the instructions, signs the declaration, passes a browser system check (internet, devices, fullscreen, resolution), and then starts the attempt. Consents and system checks are stored (migrations `202612110001_exam_consents`, `202612110002_exam_system_checks`). ADR 0022; `oes-backend/docs/exam-eligibility-api.md`, `exam-instructions-api.md`; frontend contract `oes-frontend/docs/api-contracts/exam-eligibility.md`. The student events pages link into it. Exam taking is described in the next section.
- **Other frontend features now present:** `student-results`, `student-profile`, `guardian-consent`, `account`, `notifications`.

**Date of birth and phone numbers (2026-12-11).** Registration checks the date of birth against a configurable age basis: `modules/auth/age-basis.ts` reads the age cut-off date (a new system setting in `setting-catalog.ts`, with a control on the Settings page), and school-student, bulk-upload, student-management and public-site code use it. The frontend has a shared `PhoneInput` with a country code (`components/inputs/PhoneInput.tsx`, `phone-number.ts`) used on all contact fields, and the `Calendar` input enforces the date limits.

**Demo seeds.** `npm run db:seed` (local/development only) now also runs `030_demo_schools.ts` (schools with differing boards, states and status, for list filters, search and export) and `031_demo_students.ts` (100 students across the age groups and statuses; password `Student@123`, emails `studentNNN@demo-students.example.com`). Both are committed. They belong to the demo organization of seed 010.

## Exam taking, recovery, submission, evaluation and Level 2 (OES-66 to 70, 2026-12-12)

Each step has a backend module under `oes-backend/src/modules/` and a frontend part; the API doc is the shared contract for both, and rules to confirm are listed in each doc. Migrations `202612120001` to `202612160001`.

- **Exam runner (OES-66)** (`exam-runner`; frontend `student-exam-runner`, `services/student-exam-runner`, `hooks/use-exam-runner.ts`): routes under `/api/v1/student/exam-attempts/:attemptId` (questions, answers, review flags, navigate, status, proctor events, submit; role `STUDENT`, permission `attempts:take`). The question set is fixed when the attempt starts (`exam_attempt_questions`) and comes from the exam's own questions or the template version's sections. The server owns time, order, navigation and palette status; the client timer is display only. SEQUENTIAL navigation closes earlier sections and hides later ones as stubs. A pool too small gives 409 `EXAM_NOT_READY`. `oes-backend/docs/exam-runner-api.md`.
- **Answer recovery (OES-67)** (same modules): answer versions (`STALE_ANSWER_VERSION` 409), bulk sync of the offline queue, `POST /resume`, one ACTIVE session per attempt (`X-Exam-Session-Id` header, 60 s heartbeat), and a resume policy (`exams.resume-policy` setting or per template version, captured at start). The clock never pauses. `oes-backend/docs/exam-recovery-api.md`.
- **Submission (OES-68)**: `finalizeExamAttempt` is the only code that ends an attempt (`MANUAL`, `TIMEOUT`, `PROCTOR_FORCED`). It writes one submission, a receipt and a queued receipt email in one transaction, and `POST /submit` takes an `Idempotency-Key`. A 30 s job finalizes expired attempts. New attempt status `FORCED_SUBMITTED`. The proctoring policy (`exams.proctoring-policy` or per template version) can warn, flag or force-submit. `oes-backend/docs/exam-submission-api.md`.
- **Evaluation (OES-69)** (`exam-evaluation`; frontend `features/exam-evaluation`, `services/exam-evaluation`): scoring no longer runs inside submit. Submit queues a row in `exam_evaluation_jobs`, and workers (`EVALUATION_WORKER_*` env variables) score it with retries and a dead-letter state. The module also does ranking, result publication and re-evaluation. Admin routes are under `/api/v1/admin/exams/:examId/...` (`results:read`, `results:publish`); the student reads `GET /api/v1/student/exam-attempts/:attemptId/result`. `oes-backend/docs/exam-evaluation-api.md`.
- **Level eligibility (OES-70)** (`level-eligibility`; frontend `features/level-eligibility`, `features/student-level-2`, `hooks/use-level-eligibility.ts`): a student whose result is PUBLISHED and QUALIFIED gets an `exam_level_eligibilities` row for the next level's exam, a registration (CONFIRMED when free, else PENDING_PAYMENT) and a notification. It runs on result publication, when a target exam is published, and in a 5-minute sweep; all of it is idempotent. At start, level 2 and up require an unexpired ELIGIBLE row (`LEVEL_NOT_QUALIFIED`, `ELIGIBILITY_EXPIRED`). Level 3 stays in person. The Level 2 exam reuses the same runner, recovery, submission and evaluation code. Frontend page: the Level 2 invitation (`student-level-2`). `oes-backend/docs/level-eligibility-api.md`.

Other changes in this commit: `common/errors/app-error.ts` gained error codes, `config` gained the evaluation worker variables (see `.env.example`), and new email templates were added to the catalog.

## Study material library (re-attempt engagement epic, 2026-12-12)

Portal Admins manage study materials at `/app/study-materials` (`oes-frontend/src/features/study-materials/`, sidebar "Study materials"); students browse them at `/app/student/study-materials` (`features/student-study-materials/`, also linked from the dashboard's study materials card). Backend: `oes-backend/src/modules/study-materials` (`/api/v1/admin/study-materials/*`, Portal Admin with `study-materials:read|manage`; `/api/v1/student/study-materials/*`, permission `study-materials:view`; migration `202612170001_study_materials_library`). The existing `study_materials` table was extended, not replaced: `status` (DRAFT/PUBLISHED/ARCHIVED) is the truth and `is_published` is kept in step (a trigger covers older code that writes only `is_published`). New types are PDF, VIDEO, VIDEO_LINK, ARTICLE and WORKSHEET; the legacy DOCUMENT, IMAGE and LINK rows still show on the dashboard but not in the library. Level and category are the existing `exam_level_id` and `category_id`; sections and topics are new org-level tables (`study_material_sections`, `study_material_topics`; a topic must belong to its section). Visibility is `ALL_STUDENTS`, `NON_QUALIFIED_STUDENTS` (uses the material's level, via `qualifiedLevelIds` exported by `level-eligibility`) or `SPECIFIC_CATEGORIES`, and is evaluated on the server for every list, open and download; a hidden or unknown id is 404. Files go to private object storage under generated keys (type checked by extension, MIME and magic bytes) and students get only signed URLs (`STUDY_MATERIALS_SIGNED_URL_TTL_SECONDS`, default 600); `downloadAllowed: false` makes the download endpoint 403. Articles are sanitized on write (`sanitize-html`) and again on display (`dompurify`, `components/media/SanitizedHtml`). Video links are limited to `STUDY_MATERIALS_VIDEO_PROVIDERS`. Opens and downloads are logged (`study_material_access_logs`, `study_material_downloads`; IP stored only as a peppered hash). Archive is a soft delete, with restore. Not built yet in this epic: recommendations from weak sections, re-attempt registration and reminder campaigns. Contract and rules to confirm: `oes-backend/docs/study-materials-api.md`, `oes-frontend/docs/api-contracts/study-materials.md`.

## Distributed cache (Redis) and exam paper pre-warming (2026-12-12)

`oes-backend/src/common/cache/` holds the only Redis client: `CacheService` (`deps.cache`; get/set/delete/exists/getOrSet/deleteByPattern/healthCheck, per-category hit/miss counters, circuit breaker, single-flight plus a short Redis lock against stampedes, TTL jitter) and `CacheKeys`, the key catalog. Redis is a performance layer only: PostgreSQL stays the source of truth, a Redis failure becomes a read from PostgreSQL, and `REDIS_URL` unset turns the cache off (local and tests). Exam papers are now immutable `exam_paper_snapshots` rows (student-visible content only, never answer keys). The new `exam-paper-cache` module's `exam-paper-prewarm` job pre-generates them before the exam window and caches and verifies them. Start uses a valid pre-generated paper (`exam_attempts.paper_snapshot_id`), and `GET /questions` serves stems and options from the snapshot through Redis. `exams.config_version` and `paper_version` are bumped by triggers and are part of the keys. Also cached: exam template config (instructions), tenant settings (invalidated after settings writes), the student dashboard's leaderboard count, and the admin dashboards (both invalidated on result publication or ranking). Answers, the timer and sessions are not cached. Admin readiness: `/api/v1/admin/exam-cache/exams/:examId` (+ `/prewarm`, `/stats`). Internal probe: `GET /health/redis`. Migration `202612170001_exam_paper_cache`; ADR 0023; full design, TTLs, alerts, capacity and runbook: `oes-backend/docs/caching.md`. ElastiCache itself is not provisioned yet (`REQUIREMENTS.md` item 13).

## Message queue for background work (2026-12-12)

`oes-backend/src/queue/` is the queue infrastructure: a standard versioned envelope, a `QueueBroker` port with a PostgreSQL provider (default, `queue_messages`) and an AWS SQS provider (`QUEUE_PROVIDER=sqs`, untested against real SQS), a publisher, per-queue consumers with their own concurrency, retries with backoff (0 s, 5 s, 30 s, 2 min, 10 min), dead letters in `queue_dead_letters`, the transactional outbox (`outbox_events` + relay), `processOnce` for idempotent consumers, and a monitor (gauges, `queue alert` logs, purges). The job tables stay the record of the work: a trigger on each (`queue_outbox_wake`) writes a `job.available` outbox event in the same transaction that queues a job, and a module binds its job with `BackgroundJob.queue`. Queues: `exam.evaluation` (high), `notifications` and `bulk.uploads` (normal), `reports` (low); `QUEUE_WORKER_QUEUES` picks what a process consumes; `QUEUE_WORKERS_ENABLED=false` falls back to plain polling. Answer saves and proctoring events stay synchronous by decision. Organization Admins see queue health and their dead letters at `/api/v1/admin/queues` (replay/resolve audited; permissions `queues:read|manage`). Migration `202612180001_message_queue`; ADR 0024; design, failure handling, alerts, provisioning and the local load test: `oes-backend/docs/message-queue.md`. No frontend screen.

## Personalised improvement plan after Level 1 (re-attempt engagement epic, 2026-12-12)

A student whose Level 1 result is PUBLISHED and NOT_QUALIFIED gets a plan at `/app/student/improvement-plan` (`oes-frontend/src/features/improvement-plan/`, nav "My improvement plan", plus a dashboard card). Backend: `oes-backend/src/modules/improvement-plan` (`/api/v1/student/improvement-plan/*`, `/api/v1/student/practice-tests/:id/start`; permission `improvement-plan:view`; migration `202612180001_improvement_plan`). Generation runs after commit from the exam-evaluation publish, re-evaluation and ranking paths (same pattern as level eligibility) and in a sweep job that also sends the one in-app notification (`notified_at`); it is idempotent per `(student, source attempt)`. Weak topics come from the stored evaluation; thresholds (weak 60, critical 40, target 70, per-level overrides) are the system setting `improvement-plan.config`, copied into each plan, and editable only through the system-settings API. Results store section names only, so plan topics are matched to the study-material library by name; unmatched ones appear in the plan without recommendations. Materials use the library's visibility rules (`visibleForStudent`); a plan practice test is a plan-scoped row that starts a normal practice attempt filtered to the topic (`practice_attempts.improvement_test_id`), so the existing practice engine scores it and progress is computed from evaluated attempts only. Material completion is checked on the server (minimum reading time, or 90% of a video). New plans supersede old ones; refresh keeps snapshots. All student copy is supportive (a test scans the content for banned words). Not built: re-attempt registration, reminder campaigns, admin screens for plans. Contract and as-built differences: `oes-backend/docs/improvement-plan-api.md`, `oes-frontend/docs/api-contracts/improvement-plan.md`.

## Level 1 re-attempt eligibility and re-registration (re-attempt engagement epic, 2026-12-14)

A student whose Level 1 result is published and not qualified can register for the next Level 1 cycle at `/app/student/reattempt` (`oes-frontend/src/features/reattempt/`; nav "Next attempt", dashboard card "Ready for another attempt?"), see all attempts at `/app/student/exam-history` (`features/exam-history/`), and Portal Admins set the rules at `/app/exams/level-1/reattempt-rules` (`features/reattempt-rules/`). Backend: `oes-backend/src/modules/reattempt` (`/api/v1/student/exams/level-1/{reattempt-eligibility,reattempt-cycles,reattempt/register,reattempt/create-order,reattempt/registration/:id,attempt-history}`, `/api/v1/admin/exams/level-1/{reattempt-rules,reattempt-grants}`; permissions `reattempt:use`, `reattempt-rules:read|manage`; migration `202612190001_reattempt`). A re-attempt is a registration for a different Level 1 exam: `exam_registrations` gained `exam_level_id`, `attempt_number`, `registration_type`, `reattempt_rule_id`, `idempotency_key` (still unique per exam and student; attempt numbers are generated on the server under a lock). Rules are versioned (`exam_reattempt_rules`; a save closes the current row and adds the next; defaults when none exist: 3 attempts, 30-day cooling, free). Eligibility is computed only on the server with a fixed order of reason codes; the frontend shows the server's code and message. Fees use the existing payment flow and `POST /payments/verify`, so a registration is confirmed only after server-side verification (a successful registration-fee payment confirms only INITIAL registrations). Question exposure is recorded at attempt start in `student_question_exposures` (answered or not); with `EXCLUDE_PREVIOUSLY_SEEN` the new paper excludes them, `STRICT_EXCLUSION` refuses with 409 `INSUFFICIENT_NEW_QUESTIONS`, `ALLOW_LIMITED_REUSE` fills with the least recently seen up to a limit and records them in `exam_attempts.question_selection`. The old eligibility endpoint in exam-attempts was replaced; the unlinked `student-exam-result/pages/ReattemptPage.tsx` is dead code to remove. Not built: coupons on re-attempt fees, an admin screen for grants (API only), reminder campaigns. Contract and as-built differences: `oes-backend/docs/reattempt-api.md`, `oes-frontend/docs/api-contracts/reattempt.md`.
