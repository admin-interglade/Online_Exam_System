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
