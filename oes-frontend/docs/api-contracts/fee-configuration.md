# Registration fee and coupon configuration — frontend contract

**Source:** ticket "Registration fee and discount configuration". Pages:
`/app/payments/fees` and `/app/payments/coupons` (sidebar "Fees and coupons"). Viewing needs
`configuration:read`; add / edit / activate / deactivate need `configuration:manage` (both are
Organization Admin + Portal Admin in the backend matrix). The backend validates everything and
writes the audit log; the browser only checks input for quick feedback.

## Endpoints (relative to `VITE_API_BASE_URL`)

| Method | Path                                   | Used for                               |
| ------ | -------------------------------------- | -------------------------------------- |
| GET    | `/admin/fee-configurations`            | Fee list                               |
| POST   | `/admin/fee-configurations`            | Add (body as in the ticket)            |
| PUT    | `/admin/fee-configurations/:id`        | Edit                                   |
| PATCH  | `/admin/fee-configurations/:id/status` | `{ "status": "ACTIVE" \| "INACTIVE" }` |
| GET    | `/admin/coupons`                       | Coupon list                            |
| POST   | `/admin/coupons`                       | Create (body as in the ticket)         |
| PUT    | `/admin/coupons/:id`                   | Edit                                   |
| PATCH  | `/admin/coupons/:id/status`            | `{ "status": "ACTIVE" \| "INACTIVE" }` |

Writes: the response body is not used; the lists are re-read afterwards. Every save and status
change is confirmed by the admin first (review step / confirmation dialog).

## Lists

Read as `{ data: [...] }` (the ticket), with `meta.pagination.totalItems` when paged, or
`{ data: { items, page: { totalItems } } }`. Without a total, no pager is shown.

**Query parameters sent** (the ticket names the filters but not the parameter names; please
confirm): `page`, `pageSize`, and when set — fees: `categoryId`, `examCycleId`, `status`;
coupons: `q` (code search), `status`, `discountType`.

Fee item: the ticket's fields; optional `categoryName`, `examCycleName` are shown when present
(otherwise the category name comes from `GET /public/categories`, and the cycle id is shown).
Coupon item: the ticket's request fields plus `id`; optional `usedCount` (shown as "12 of 100
used") and `currency` (for FLAT amounts). `usageLimit: null` = unlimited; `schoolIds: []` = all
schools. `FIXED` is read as `FLAT`.

## Errors

- `409` fee → "overlaps these dates" (conflicting effective period); `409` coupon → "code already
  exists".
- `400/422` → "Some values were not accepted"; `error.details[].field` matching a form field
  highlights it.
- `403` → no permission.

## Student side

`POST /student/registration-fee/validate-coupon` now also sends `examCycleId` when the fee
response (`GET /student/registration-fee`) includes one, and reads the optional `currency` and
`discountType` in the answer. The displayed discount and total remain the backend's.

## Requests to the backend

1. **Exam cycles.** There is no exam-cycle list API, so admins type the exam cycle ID. An options
   endpoint (id + name) would let the form offer a dropdown; including `examCycleName` in the fee
   list would help too.
2. **Filter parameter names** as above.
3. **School restriction picker** uses `GET /admin/schools` (active schools, first 100 by name);
   it needs `schools:manage`, which both admin roles have.
