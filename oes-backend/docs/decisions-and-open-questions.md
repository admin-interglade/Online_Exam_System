# Decisions, assumptions and open questions

Status: **proposed, pending approval** by the architecture/tech lead.

## Stack decisions

No backend stack was pre-approved, so these are recommendations, chosen to match the
frontend's conventions (TypeScript 6 strict, ESLint 9 strictTypeChecked, Prettier, Vitest).

| Concern             | Choice                                          | Why                                                                                                      |
| ------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Runtime / language  | Node.js 22 LTS, TypeScript 6 (strict, ESM)      | One language across frontend and backend; shared conventions and hiring pool                             |
| Framework           | Express 5                                       | Most widely known Node framework, large middleware ecosystem, native async error handling                |
| Database            | PostgreSQL 17                                   | Relational integrity for exams/results, transactions, RLS for tenant isolation, mature managed offerings |
| Data access         | Kysely + `pg`                                   | Type-safe SQL builder (parameterized), built-in migrator, no ORM magic hiding query cost                 |
| Validation / config | zod 4 (+ in-house `ApiRouter`)                  | One schema for validation, types and OpenAPI; also validates env                                         |
| Logging             | pino (per-request child logger)                 | Structured JSON, low overhead, built-in redaction                                                        |
| HTTP client         | Native `fetch` (undici) wrapper                 | No dependency; TLS verification by default; timeouts, retries, error normalization added in one place    |
| API docs            | zod `toJSONSchema` + swagger-ui-express (3.1)   | Generated from route schemas, so it cannot drift                                                         |
| Security            | helmet, cors, express-rate-limit, cookie-parser | De-facto standard Express security middleware, widely maintained                                         |
| Password hashing    | Node `crypto.scrypt` (OWASP params)             | No native dependency; swap to Argon2id if preferred (interface ready)                                    |
| Testing             | Vitest + loopback `inject` + real PostgreSQL    | Same runner as the frontend; real HTTP against an ephemeral port                                         |
| Shutdown            | close-with-grace                                | Small, handles signals and fatal errors uniformly                                                        |

Runtime dependencies: 13. Dev dependencies: 14.

## Assumptions

1. **Session auth via HttpOnly cookie**, matching the frontend (`withCredentials: true`).
   CSRF is handled by SameSite + origin verification. No tokens in JS.
2. **Role codes** `STUDENT`, `SCHOOL_ADMIN`, `PORTAL_ADMIN`, `ORGANIZATION_ADMIN` are shared with the frontend.
3. **Tenancy:** one organization → many schools. Rows carry `organization_id` (+ `school_id`).
   Organization-level principals see all schools in their organization.
4. **Frontend and API may be on different origins** (`localhost:5173` → `localhost:8080`), so CORS with credentials is configured.
5. TLS terminates at a load balancer in deployed environments. In-process TLS is supported but optional.
6. API base `…/api` (frontend default `VITE_API_BASE_URL=http://localhost:8080/api`); business routes under `/api/v1`.
7. Single region, horizontally scaled stateless instances.

## Open questions for approval

| #   | Question                                                                                                         | Impact / default until answered                           |
| --- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 1   | Is the stack above approved (vs. e.g. NestJS, Java/Spring)?                                                      | Everything. Default: as built                             |
| 2   | Hosting platform and secret store (AWS/Azure/GCP/on-prem)?                                                       | Secret injection, log routing, backups                    |
| 3   | Session store: PostgreSQL table or Redis?                                                                        | Identity module; Redis also needed for shared rate limits |
| 4   | Enable PostgreSQL Row-Level Security as a second tenant-isolation layer?                                         | Migration and connection patterns                         |
| 5   | Is a PORTAL_ADMIN a platform-wide operator (`tenant: null`) or organization-scoped?                              | Tenant guard semantics                                    |
| 6   | MFA requirement for admin roles; SSO providers per organization/school?                                          | Identity module, IdP adapter                              |
| 7   | Approved providers for email, SMS/OTP, storage, payments?                                                        | Live adapters (mocks only today)                          |
| 8   | Data-retention periods for attempts, results, audit and logs; applicable regulations (e.g. India DPDP Act 2023)? | Retention jobs, storage costs                             |
| 9   | RPO/RTO targets and expected peak concurrency during exams?                                                      | Pool sizing, autoscaling, load tests                      |
| 10  | Metrics/tracing backend (Prometheus, OpenTelemetry vendor)?                                                      | `MetricsRecorder` implementation                          |
| 11  | Argon2id (native dependency) vs. scrypt for passwords?                                                           | `PasswordHasher` implementation                           |
| 12  | Should the API and frontend be served same-origin behind one proxy?                                              | Could tighten CORS/cookies (SameSite=Strict)              |

## OES-33 student self-registration: assumptions to confirm

Each item is one constant or variable to change (`src/modules/auth/registration.rules.ts`,
`.env.example`).

| #   | Assumption                                                                                                                                                                            | Where                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1   | Endpoint is `POST /api/v1/auth/register` (the ticket's `/api/auth/register` plus the API version)                                                                                     | `modules/auth`            |
| 2   | Request fields are camelCase (`dateOfBirth`, `schoolId`, `schoolNameOther`, `parentGuardianName`)                                                                                     | `auth.schemas.ts`         |
| 3   | Self-registered students join one organization, set by `AUTH_REGISTRATION_ORGANIZATION_ID`                                                                                            | `.env.example`            |
| 4   | Grades 1–12; genders MALE, FEMALE, OTHER, PREFER_NOT_TO_SAY; age 4–25 accepted                                                                                                        | `registration.rules.ts`   |
| 5   | Age is calculated from today's date in India Standard Time (`Asia/Kolkata`)                                                                                                           | `registration.rules.ts`   |
| 6   | Client-sent `age` is accepted but ignored; the server's age is stored                                                                                                                 | `auth.schemas.ts`         |
| 7   | Mobile: 7–15 digits, optional "+", separators removed before the uniqueness check. Numbers with and without a country code (`+919876543210` vs `9876543210`) are treated as different | `registration.rules.ts`   |
| 8   | Email and mobile are unique platform-wide                                                                                                                                             | migration `202612020003`  |
| 9   | Category = the single active category whose age AND grade ranges both match. None or several → `PENDING_REVIEW` with a reason, for an admin                                           | `student-categories`      |
| 10  | Rate limit: 20 registrations per IP per 10 minutes (schools may share one IP). No CAPTCHA yet (no verification adapter exists)                                                        | `.env.example`            |
| 11  | Duplicate email/mobile returns 409 with field details, as the ticket requires. This reveals that an account exists; the rate limit is the mitigation                                  | `registration.service.ts` |

## OES-34 email and mobile OTP verification: decisions to confirm

| #   | Decision                                                                                                                                                                                                                                                                                                | Where                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 1   | **Identity during registration.** Login does not exist yet, so `POST /auth/register` sets a signed, HttpOnly, SameSite=Strict cookie (`oes_registration`, 120 min). OTP endpoints accept no student id: the cookie is the only proof. Verifying from another browser is not possible until login exists | `registration-flow.ts`            |
| 2   | **Attempt rule (the ticket asks for one):** 3 wrong guesses per issued code; a resent code gets a new allowance; at most 3 resends, so at most 12 guesses per contact method                                                                                                                            | `otp-policy.ts`, `AUTH_OTP_*`     |
| 3   | One challenge per student and contact type. A resend replaces the code in place (old code invalid immediately). `send-otp` never sends a second code; new codes come only from `resend-otp`                                                                                                             | migration `202612020004`          |
| 4   | Cooldown 60 s (configurable). A failed delivery does not consume a resend or start a cooldown                                                                                                                                                                                                           | `contact-verification.service.ts` |
| 5   | Codes are stored as HMAC-SHA256 with a key derived from `COOKIE_SECRET` (rotating that secret voids pending codes, which expire within 10 min anyway)                                                                                                                                                   | `otp.ts`                          |
| 6   | Added `GET /auth/verification-status` (not in the ticket) so the page shows the server's attempts, resends and cooldown after a refresh                                                                                                                                                                 | `auth.controller.ts`              |
| 7   | Login and payment do not exist yet. They must use `requireVerifiedContacts` (or `ContactVerificationService.assertContactVerified`), which returns 403 `CONTACT_VERIFICATION_REQUIRED` until every required contact is verified                                                                         | `modules/auth/index.ts`           |
| 8   | After the resend limit the student cannot continue alone; support or a future admin action must reset the challenge                                                                                                                                                                                     | —                                 |
| 9   | Local development only: `GET /__dev/outbox` shows messages the mock email/SMS adapters recorded (codes are never logged). Registered only when `APP_ENV=local`                                                                                                                                          | `routes/dev-outbox.routes.ts`     |

## OES-35 login, sessions and RBAC: decisions to confirm

| #   | Decision                                                                                                                                                                                                                                                                                                                                       | Where                                     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1   | **Paths.** The ticket names `/api/auth/*`; the backend (Express since commit 8d11cb4) versions business routes, so the endpoints are `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`                                                                                                                              | `modules/auth/auth.controller.ts`         |
| 2   | **Password hashing.** The ticket asks for bcrypt or Argon2; the project's approved hasher is scrypt (OWASP parameters, decision #11). Kept scrypt; hashes upgrade automatically on login once another hasher is approved (`needsRehash`)                                                                                                       | `common/security/password.ts`             |
| 3   | **Tokens.** The approved design (`docs/security.md`) is an opaque 256-bit session token in an HttpOnly cookie, stored as SHA-256, with absolute and idle expiry, rotated on login and revoked on logout. It has no refresh token, so none was added (no new endpoint without approval). JWTs remain reserved for future mobile/service clients | `session-store.ts`, `session-resolver.ts` |
| 4   | **Status policy.** Students may sign in while `PENDING_PAYMENT` (they must pay). Admins must be `ACTIVE`. `SUSPENDED` and `DISABLED` cannot sign in, and existing sessions stop on their next request. Contact verification is required for students only                                                                                      | `access.ts`                               |
| 5   | **Unverified students** with a correct password get no session: they receive the registration-flow cookie and `403 CONTACT_VERIFICATION_REQUIRED`, so they can verify from any browser                                                                                                                                                         | `auth.controller.ts`                      |
| 6   | **Lockout defaults:** 5 consecutive failures (each within 15 min of the previous) lock for 15 min; the count resets on success or when the lock ends; a correct password during a lock is still refused. All configurable (`AUTH_LOCKOUT_*`)                                                                                                   | `login.service.ts`                        |
| 7   | **Enumeration.** Wrong password and unknown account give the same 401 and similar timing. Lock, disabled and verification responses do reveal that the account exists (the ticket requires those messages); the rate limit is the mitigation                                                                                                   | `login.service.ts`                        |
| 8   | **Remember me:** 30-day absolute / 7-day idle with a persistent cookie; otherwise `SESSION_TTL_MINUTES` / `SESSION_IDLE_TIMEOUT_MINUTES` with a browser-session cookie                                                                                                                                                                         | `.env.example`                            |
| 9   | **Roles and tenancy.** `users.role` replaced by `roles`, `permissions`, `role_permissions`, `user_roles` (data migrated). Tenant scope: Organization and Portal Admins = organization, School Admin = their school (no school = no access), Student = none (ownership checks only). PORTAL_ADMIN stays organization-scoped until decision #5   | migration `202612020005`, `access.ts`     |
| 10  | **Admin provisioning.** No admin-management screen exists; `npm run auth:create-user` creates admin accounts (password read from the terminal, never from arguments). Seeds create no accounts                                                                                                                                                 | `modules/auth/cli/create-user.ts`         |
| 11  | Usernames are optional (students register without one), 3–50 characters, start with a letter, unique, case-insensitive                                                                                                                                                                                                                         | migration `202612020005`                  |
| 12  | Forgot-password and OTP login are out of scope; the login page links "Forgot your password?" to the contact page until a reset workflow exists                                                                                                                                                                                                 | frontend `LoginForm.tsx`                  |
