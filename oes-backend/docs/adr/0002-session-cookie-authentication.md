# 0002. Opaque HttpOnly session cookie, not access/refresh JWTs

- Status: Accepted (2026-12-02). Amended by [0007](0007-access-and-refresh-tokens.md): the session now carries an opaque access token and an opaque refresh token, still no JWT.
- Context ticket: OES-1, OES-35

## Context

OES-1 mentions token-based authentication. The built login (OES-35) issues an opaque, random
256-bit token in the HttpOnly `oes_session` cookie and stores only its SHA-256 in `auth_sessions`.
The frontend sends cookies (`withCredentials`) and never handles tokens.

## Decision

Keep server-side sessions with the opaque cookie. Every request re-reads the user's status,
roles and permissions, so suspending a user or changing a grant takes effect immediately, and
logout revokes the session server-side.

## Consequences

- No token in browser storage (XSS cannot steal one); CSRF is handled by SameSite cookies plus the
  origin check.
- One database read per request for the session; acceptable at the expected load, and the
  resolver is an interface if a cache is needed later.
- A future mobile client or third-party API would need a separate token flow (new ADR).
