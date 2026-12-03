# 0007. Opaque access and refresh tokens on the server-side session

- Status: Proposed (2026-12-03), pending tech-lead approval. Amends [0002](0002-session-cookie-authentication.md).
- Context ticket: session management (secure sessions after logout, admin idle timeout, password change)

## Context

The session-management requirements ask for access-token and refresh-token authentication in
secure HTTP-only cookies, server-side revocation on logout, a configurable idle timeout for the
administrative portals (Portal, School and Organization Admin), an exemption for a student's exam
in progress, and session handling after a password change.

ADR 0002 chose one opaque session cookie, checked against the database on every request, and
rejected JWTs because they cannot be revoked immediately. The approved API reference defines
R2 login, R5 change-password, R6 logout and R7 me, and no refresh, session-list, heartbeat or
idle-policy endpoints. The requirements say to work within the existing architecture rather
than add endpoints that are not in the approved reference.

## Decision

Keep the server-side session of ADR 0002 and give it two opaque tokens instead of one. No JWT,
no new endpoint.

| Token   | Cookie                                                                                          | Lifetime                                | Stored as                                     |
| ------- | ----------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------- |
| Access  | `SESSION_COOKIE_NAME` (`oes_session`), HttpOnly, `SameSite=Lax`, `Path=/`                       | `SESSION_ACCESS_TOKEN_TTL_MINUTES` (15) | SHA-256 in `auth_sessions.token_hash`         |
| Refresh | `SESSION_REFRESH_COOKIE_NAME` (`oes_refresh`), HttpOnly, `SameSite=Strict`, `Path=/api/v1/auth` | The session's idle and absolute expiry  | SHA-256 in `auth_sessions.refresh_token_hash` |

- **Every protected request** checks the access token server-side: hash lookup, not revoked,
  access token not expired, idle and absolute expiry, account status, and roles and permissions
  re-read from the database. Revocation still takes effect on the next request.
- **Refresh goes through R7** (`GET /api/v1/auth/me`). When the access token has expired, the
  endpoint checks the refresh cookie (revocation, idle and absolute expiry, account status),
  under a row lock, before it issues new tokens. Both tokens rotate on every refresh.
- **Replay detection.** The refresh token that a rotation replaced is kept as a hash. If it comes
  back within `SESSION_REFRESH_REUSE_GRACE_SECONDS` (30), it is a concurrent refresh (two tabs):
  the response succeeds without new cookies, and the browser keeps the winner's cookies. If it
  comes back later, it is a replay and the whole session is revoked (`REFRESH_REUSE`, audited).
- **Logout (R6)** revokes the session identified by either cookie, so an expired access token
  still signs out, and clears both cookies. It is idempotent and protected by the CSRF origin
  check, which now also covers the refresh cookie.
- **Admin idle timeout.** Portal, School and Organization Admin sessions use
  `AUTH_ADMIN_IDLE_TIMEOUT_MINUTES` (15). The organization's `auth.session-policy` system
  setting can override it, and "Remember me" never relaxes it. The policy is re-read on every
  refresh, so a change reaches live sessions within one access-token lifetime. The server
  enforces it on every request and refresh. R7 reports the policy (`session.idleTimeoutSeconds`,
  `idleWarningSeconds`, `idleTimeoutEnforced`) so the app can warn, and the app's "keep-alive"
  while the admin is active is an ordinary R7 call.
- **Exam in progress.** A student session that has timed out (idle or absolute) stays valid
  while the student has an `IN_PROGRESS` attempt whose `expires_at` has not passed, plus
  `AUTH_EXAM_SESSION_GRACE_SECONDS` (120) for the final submission, and never longer.
  Submitted, auto-submitted, abandoned and disqualified attempts give no exemption. Revocation
  and account status still apply. The exams module owns this rule (`activeExamAttemptDeadline`).
- **Password change (R5)** revokes every other session and rotates this session's tokens. With
  `AUTH_PASSWORD_CHANGE_SIGN_OUT_CURRENT=true` it also ends this session. The response says
  which (`nextStep: CONTINUE | SIGN_IN`).
- Neither token appears in a response body or a log.

## Consequences

- The security properties of ADR 0002 are unchanged: no token is readable by JavaScript, and
  revocation and privilege changes are immediate. A leaked access token is usable for at most
  15 minutes, a leaked refresh token is detected when the legitimate user refreshes, and the
  refresh token never reaches business endpoints or their logs.
- `GET /auth/me` changes state when it refreshes, which is the same class of side effect as the
  `last_seen_at` touch on every request. It cannot be triggered cross-site with the refresh
  cookie, because that cookie is `SameSite=Strict`.
- Sessions created before the migration have no refresh token and end within 15 minutes. Their
  users sign in again once.
- Exam heartbeats, an admin session list and a remote "sign out everywhere" still need approved
  endpoints. When the exam-taking module exists, its heartbeat should run through its own
  routes, and this exemption will cover it automatically.
- If the API reference later approves a dedicated refresh endpoint, it can call
  `SessionService.refresh` unchanged.
