# 0001. Keep the `{ data }` / `{ error }` response envelope

- Status: Accepted (2026-12-02)
- Context ticket: OES-1 (Platform Foundation & Architecture)

## Context

OES-1 and several API-reference examples show responses as `{ "success": true, "message": …, "data": … }`.
The backend was already built with `{ "data": …, "meta"?: … }` for success and
`{ "error": { "code", "message", "correlationId", "details"? } }` for errors, and the frontend
(registration, verification, login, session bootstrap) parses exactly that.

## Decision

Keep the existing envelope for every functional API. The HTTP status says success or failure; the
error body carries a stable machine-readable `code` and a `correlationId` for support.
Pagination is `meta.pagination` (`page`, `pageSize`, `totalItems`, `totalPages`). Field names are
camelCase.

## Consequences

- No breaking change for the built frontend.
- Ticket examples written as `{ success, data }` are read as "the data inside `data`".
- One exception exists for a contract the frontend had already built against: see ADR 0006.
