# API conventions

## Base URL and versioning

- Business endpoints: `https://<host>/api/v1/<module>/...`. Health probes: `/health/live`, `/health/ready`.
- The major version is in the path. Additive changes (new endpoints, new optional fields)
  stay in `v1`. Breaking changes ship as `/api/v2` alongside v1 with a published deprecation date.
- Resources are plural nouns; actions that are not CRUD use a sub-resource verb:
  `POST /api/v1/exam-sessions/{id}/submit`.

## Methods and status codes

| Method   | Use                             | Success                          |
| -------- | ------------------------------- | -------------------------------- |
| `GET`    | Read (safe, cacheable=no-store) | 200                              |
| `POST`   | Create / non-idempotent action  | 201 (create) / 200 / 202 (async) |
| `PUT`    | Full replace (idempotent)       | 200                              |
| `PATCH`  | Partial update                  | 200                              |
| `DELETE` | Remove (idempotent)             | 204                              |

| Status  | Code(s)                                             | When                                                                                                              |
| ------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 400     | `VALIDATION_FAILED`, `BAD_REQUEST`                  | Schema violation, malformed JSON                                                                                  |
| 401     | `UNAUTHENTICATED`                                   | No/expired/revoked session                                                                                        |
| 403     | `FORBIDDEN`, `ORIGIN_NOT_ALLOWED`, `HTTPS_REQUIRED` | Missing permission, or a client-supplied school/student id outside the caller's scope (audited); CSRF; plain HTTP |
| 404     | `NOT_FOUND`                                         | A resource loaded by its own id that is missing **or in another tenant** (never reveal existence)                 |
| 409     | `CONFLICT`                                          | State conflict, duplicate, stale version                                                                          |
| 413/415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`       | Body limits                                                                                                       |
| 429     | `RATE_LIMITED` (+ `Retry-After`)                    | Throttled                                                                                                         |
| 500     | `INTERNAL_ERROR`                                    | Bug: generic message, details only in logs                                                                        |
| 502/503 | `UPSTREAM_ERROR`, `SERVICE_UNAVAILABLE`             | Provider failure, shutting down                                                                                   |

## Envelopes

```jsonc
// success
{ "data": { "id": "0193…", "name": "Term 1" } }

// paginated list
{ "data": [ … ], "meta": { "pagination": { "page": 1, "pageSize": 20, "totalItems": 41, "totalPages": 3 } } }

// error (all errors, including 404 for unknown routes)
{ "error": {
    "code": "VALIDATION_FAILED",
    "message": "The request contains invalid data.",
    "correlationId": "cor_01jxyz…",
    "requestId": "req_01jxyz…",
    "details": [ { "field": "body.email", "issue": "Invalid email address" } ] } }
```

Clients branch on `error.code`, show their own copy (the frontend does), and quote
`correlationId` in support requests. `message` is safe but generic.

## Validation

Every route is declared through `ApiRouter` (`common/http/api-router.ts`) with zod schemas
for `params`, `query`, `body` and `response`. Use `z.strictObject` for bodies (unknown fields rejected, which blocks mass
assignment), bound every string (`text(max)`), and prefer enums and UUIDs. Response schemas
strip anything not declared, so internal columns cannot leak.

## Pagination, sorting, filtering

- `?page=1&pageSize=20` (1-based, max 100), using `paginationQuerySchema`.
- `?sort=-createdAt,name`, built with `sortQuerySchema([...allowlist])`. Unknown fields are a 400.
- Filters are explicit named params (`?status=active&schoolId=…`) declared per endpoint.
- For large or append-heavy collections, use cursor pagination (`?cursor=<opaque>&limit=50`,
  `meta.nextCursor`).

## Formats

- JSON fields camelCase; timestamps ISO-8601 UTC (`2026-11-28T09:30:00.000Z`); IDs UUID strings.
- Money: integer minor units + ISO-4217 currency (`{ "amountMinor": 50000, "currency": "INR" }`).

## Headers

| Header            | Direction | Purpose                                                                         |
| ----------------- | --------- | ------------------------------------------------------------------------------- |
| `X-Correlation-ID` | both     | The business operation's id; the browser keeps one per exam attempt, login or payment (8–64 safe chars, else generated) |
| `X-Request-Id`    | both      | This request's own id (accepted if 8–64 safe chars, else generated)             |
| `Idempotency-Key` | request   | Required on retry-able `POST`s that create money/messages (see integrations.md) |
| `Retry-After`     | response  | With 429/503                                                                    |
| `traceparent`, `tracestate` | request | W3C Trace Context from the browser or a proxy; the request's span continues it (docs/apm-tracing-metrics-api.md) |
| `X-Trace-Id`      | response  | The trace id of the request, only when tracing is enabled; search the logs for `traceId` |

## OpenAPI

Generated from route schemas (`routes/openapi.ts`, using zod's `z.toJSONSchema`). Swagger UI
at `/docs`, JSON at `/docs/json` (disabled in production by default). `npm run openapi:export`
writes `dist/openapi.json`, and CI uploads it as an artifact for contract review. Give shared
DTO schemas an id with `.meta({ id: 'Name' })` so they appear as reusable components.
