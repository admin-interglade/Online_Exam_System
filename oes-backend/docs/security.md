# Security standards

Baseline: OWASP ASVS 4 (Level 2), OWASP API Security Top 10 (2023), and the OWASP Cheat Sheet
Series referenced below. The foundation implements the shared controls. Modules must follow
the rules marked **Module rule**.

## Transport (HTTPS/TLS)

- Production traffic is HTTPS only. TLS ≥ 1.2 terminates at the load balancer/ingress
  (recommended) or in-process via `TLS_CERT_FILE`/`TLS_KEY_FILE` (`minVersion: TLSv1.2`).
- `REQUIRE_HTTPS` (default on in staging/production) rejects plain HTTP with `403 HTTPS_REQUIRED`.
  `/health/*` is exempt for in-cluster probes.
- `X-Forwarded-*` headers are honoured **only** from `TRUST_PROXY` addresses. `true` is
  forbidden in deployed environments (it would let clients spoof IPs and protocol).
- HSTS `max-age=31536000; includeSubDomains`. Add `preload` once all subdomains are HTTPS.
- Outbound: HTTPS-only provider URLs, certificate verification always on
  (`NODE_TLS_REJECT_UNAUTHORIZED=0` blocks startup). Use `NODE_EXTRA_CA_CERTS` for private CAs.
- Database: `verify-full` TLS enforced in staging/production.

## Headers, CORS, CSRF (Secure Headers / CORS / CSRF cheat sheets)

- helmet defaults plus a strict API CSP (`default-src 'none'; frame-ancestors 'none'`),
  `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on API responses, no `X-Powered-By`.
- CORS: exact-origin allowlist (`CORS_ALLOWED_ORIGINS`), credentials allowed, https-only in deployed envs.
- CSRF: the session is an HttpOnly, `SameSite=Lax`, `Secure` cookie, **and** every
  state-changing request carrying the session cookie must have an allowlisted `Origin`/`Referer`
  (`403 ORIGIN_NOT_ALLOWED`). **Module rule:** never change state on `GET`.

## Authentication and sessions (Session Management / Authentication cheat sheets)

Contracts only (`common/security/session.ts`); the identity module implements them.

- Two opaque 256-bit tokens per server-side session (ADR 0007), both HttpOnly; store only SHA-256 hashes.
  - Access token: the session cookie (`__Host-` prefix in deployed envs), `SameSite=Lax`, 15 min.
  - Refresh token: `SameSite=Strict`, `Path=<API_PREFIX>/v1/auth` (`__Secure-` prefix in deployed
    envs). `GET /auth/me` uses it to renew an expired access token, and both tokens rotate. Reusing a
    rotated refresh token after the 30 s grace window revokes the session (`REFRESH_REUSE`).
- Absolute TTL (`SESSION_TTL_MINUTES`, default 8 h) plus idle timeout (`SESSION_IDLE_TIMEOUT_MINUTES`,
  default 30 min; administrators `AUTH_ADMIN_IDLE_TIMEOUT_MINUTES`, default 15 min, overridable per
  organization by the `auth.session-policy` setting). Enforced server-side on every request and refresh.
- A student's exam attempt in progress holds the session open until the attempt deadline plus
  `AUTH_EXAM_SESSION_GRACE_SECONDS`, and never longer. Revocation and account status still apply.
- Rotate on login, refresh and password change. Revoke on logout (either cookie identifies the
  session), password change, reset and admin action (`SessionStore.revoke`/`revokeAllForUser`).
  Revocation takes effect on the next request.
- Login, OTP and password-reset endpoints get strict per-route rate limits plus per-account
  throttling, generic failure messages (no user enumeration), and audit events.
- If tokens (JWT) are ever needed for mobile/service clients: short-lived (≤ 15 min), audience
  and issuer checked, a pinned algorithm, and a revocation list.

## Authorization (Authorization cheat sheet; API1/API5 BOLA/BFLA)

- Deny by default. Every non-public route uses `requireAuth` or `requireAccess({ anyRole, allPermissions })`.
- Prefer permissions (`<module>:<action>`) over role checks. Roles map to permissions in the identity module.
- **Module rule:** object-level checks in services: `requireTenant`, `assertWithinTenant`
  (404 across tenants for resources loaded by id), `isOwner` for user-owned records. Repositories
  scope every query by tenant.
- Client-supplied `schoolId` / `studentId` values are checked with `requireScope` (modules/auth)
  before the controller runs: 403 when outside the caller's scope. Every 403 is audited as
  `auth.access.denied`. Matrix and rules: [rbac.md](rbac.md), [ADR 0003](adr/0003-rbac-permission-matrix-and-data-scope.md).
- The frontend's role checks are UX only; the backend authorizes every request.

## Input and data access

- zod validation on all inputs; `strictObject` bodies; bounded strings; allowlisted sort fields.
- Kysely builds parameterized SQL. **Module rule:** never interpolate user input into `sql.raw`
  or identifiers; use the `sql` template's parameters.
- Response schemas prevent excessive data exposure (API3).
- Body size limit (`BODY_LIMIT_BYTES`), request timeout, `maxParamLength` (API4).

## Rate limiting

Global per-IP limit (`RATE_LIMIT_MAX`/`RATE_LIMIT_WINDOW_MS`) with `429 + Retry-After`. The
store is in-memory, i.e. per instance. **Before running more than one instance**, configure a
shared Redis store, and add per-user limits on expensive endpoints.

## Passwords (Password Storage cheat sheet)

`ScryptPasswordHasher`: scrypt N=2^17, r=8, p=1, 16-byte salt, PHC-format string, `needsRehash`
for upgrades, constant-time comparison. Policy: minimum 12 characters (NIST/ASVS), maximum 128,
all characters allowed, no composition rules, breached-password check (k-anonymity API, when
approved), and MFA for administrative roles (**open question**).

## File uploads (File Upload cheat sheet)

`common/security/upload-policy.ts`: allowlist by magic bytes, size limits at the parser,
generated storage keys (never user file names), private object storage + short-lived signed URLs,
`Content-Disposition: attachment`, malware scan before availability, checksum and audit.

## Secrets management

- Never in git (`.env*` ignored except `.env.example` with placeholders; `*.pem`/`*.key` ignored).
- Staging/production: injected by the platform secret store (e.g. AWS Secrets Manager, Azure Key
  Vault, GCP Secret Manager, or Kubernetes secrets with KMS encryption). Access is scoped per environment.
- Rotate `COOKIE_SECRET`, DB credentials and provider keys on a schedule and on staff changes.
  The config rejects the `.env.example` placeholder in deployed environments.
- Never log secrets: pino redaction (`LOG_REDACT_PATHS`) and audit metadata redaction.

## Sensitive data

- Students' personal data is minimised in logs: IDs only; `maskEmail`/`maskPhone` when a hint is unavoidable.
- Query strings are not logged (they may carry tokens).
- Errors never return stack traces, SQL, or provider responses.

## Supply chain

- `npm ci --ignore-scripts` in CI and Docker; lockfile committed; `npm run audit:deps` gate (high+).
- Enable Dependabot/Renovate for weekly updates. Review new dependencies in PRs (licence, maintenance, size).
