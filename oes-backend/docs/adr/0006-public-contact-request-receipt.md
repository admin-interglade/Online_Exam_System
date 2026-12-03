# 0006. `success: true` in the public enquiry receipt

- Status: Accepted (2026-12-02)
- Context ticket: OES-32 (contact / enquiry form)

## Context

OES-32 specifies `POST /api/contact-requests` with a snake_case body (`enquiry_type`,
`captcha_token`) and the response `{ "success": true, "data": { "reference_no": "ENQ-…" } }`.
The frontend form is already built against that exact shape: it treats any response without
`success: true` as "not saved". ADR 0001 keeps `{ data }` as the envelope.

## Decision

`POST /api/v1/contact-requests` returns `201 { "success": true, "data": { "reference_no": … } }`
and accepts the snake_case body as specified. This is a superset of the standard envelope (`data`
is still there), limited to this one public endpoint. Errors use the standard error envelope.
The admin endpoints (`/api/v1/admin/contact-requests`) follow the normal conventions (camelCase,
`{ data, meta.pagination }`).

## Consequences

- The built form works without a frontend change.
- New endpoints must not copy this; they follow ADR 0001.
