# Payment reconciliation — frontend contract (pending backend confirmation)

**Source:** ticket "Payment webhooks and daily reconciliation". The webhook
(`POST /api/webhooks/payments/:gateway`), signature checks, pending re-checks and the daily job are
backend-only; the browser never calls them. The Organization Admin UI calls exactly the three
endpoints below (`src/services/endpoints/payment-reconciliation-endpoints.ts`), relative to
`VITE_API_BASE_URL` (`…/api/v1`).

The ticket names the endpoints but not their response bodies, so the shapes below are what the
frontend reads. The parser accepts the listed alternatives; anything else that is optional is
shown as "Not available" (never as 0). Fields not listed are ignored, so secrets or raw gateway
payloads are never displayed.

## Pages

| Route                                 | Who                                       | Shows                                                          |
| ------------------------------------- | ----------------------------------------- | -------------------------------------------------------------- |
| `/app/payments/reconciliation`        | `ORGANIZATION_ADMIN` with `payments:read` | Runs (latest first), latest run summary, unresolved alert, Run |
| `/app/payments/reconciliation/:runId` | same                                      | Run summary and its mismatches; mismatch details (read-only)   |

## GET `/admin/payments/reconciliation?page=1&pageSize=20`

Either `{ "data": [run, …], "meta": { "pagination": { page, pageSize, totalItems, totalPages } } }`
(api-conventions.md) or `{ "data": { "items": [run, …], "page": { … } } }`. Shown in the order
sent (latest first). The list is re-read every 10 s while any run is in progress.

```jsonc
{
  "id": "RUN-42", // required (or "runId")
  "status": "PARTIAL", // required: SUCCESS | PARTIAL | FAILED | IN_PROGRESS
  // also read: COMPLETED/SUCCEEDED → SUCCESS; PARTIALLY_SUCCESSFUL/COMPLETED_WITH_ERRORS → PARTIAL;
  // RUNNING/QUEUED/PENDING/ACCEPTED/STARTED → IN_PROGRESS. Other values are shown by name.
  "executedAt": "2026-12-04T01:00:00Z",
  "periodStart": "2026-12-03", // or "period": { "from", "to" }
  "periodEnd": "2026-12-03",
  "trigger": "SCHEDULED", // or MANUAL
  "totals": { "processed": 120, "matched": 117, "mismatched": 3, "missing": 1, "unresolved": 2 },
  "amountDiscrepancy": { "amount": 1180, "currency": "INR" },
  "errors": ["…"], // strings or { "message" }
  "warnings": ["…"],
}
```

## GET `/admin/payments/reconciliation/:runId/mismatches?page=1&pageSize=20`

Same list envelope. Each mismatch:

```jsonc
{
  "id": "MM-1", // required
  "type": "AMOUNT_MISMATCH", // required: MISSING_TRANSACTION | AMOUNT_MISMATCH | DUPLICATE |
  //  STATUS_MISMATCH | SETTLEMENT_MISMATCH (MISSING_INTERNAL / MISSING_GATEWAY also read)
  "missingFrom": "INTERNAL", // INTERNAL | GATEWAY, for missing transactions
  "internalReference": "PAY-1001",
  "gatewayReference": "pay_GW1001",
  "internalAmount": 1180,
  "gatewayAmount": 1080,
  "currency": "INR",
  "internalStatus": "SUCCESS", // PENDING | SUCCESS | FAILED | REFUNDED
  "gatewayStatus": "captured", // gateway's own wording, shown as sent
  "detectedAt": "2026-12-04T01:05:00Z",
  "investigationStatus": "OPEN", // OPEN | UNDER_REVIEW | RESOLVED (missing = unresolved)
  "reason": "Gateway captured a different amount",
  "resolutionNotes": null,
}
```

No resolve/update action is offered: the ticket defines no API for it.

## POST `/admin/payments/reconciliation/run`

Body `{}`, header `Idempotency-Key: <uuid>` (one per confirmed click). The frontend reads either a
full run, or `{ "data": { "runId", "status" } }` (e.g. `202` with `status: "ACCEPTED"`). An
in-progress or missing status is shown as "Reconciliation started", never as completed; the runs
list is then re-read. Errors: `409` → "A reconciliation is already running"; `403` → no permission;
`429` → requested too recently.

## Requests to the backend

1. **Permission.** There is no reconciliation permission in the matrix, so the UI uses
   `ORGANIZATION_ADMIN` + `payments:read`. Please add e.g. `payments:reconcile`
   (Organization Admin) and enforce it on these APIs; the frontend then switches to it in
   `src/features/payment-reconciliation/access.ts`.
2. **Alerts.** The existing notifications API is student-only (`/student/notifications`,
   `notifications:read` is STUDENT-only), so Organization Admins have no notification feed yet.
   Until then the dashboard shows the latest run's `totals.unresolved` as the alert. When an admin
   feed exists, linking alerts to `/app/payments/reconciliation/<runId>` works with the existing
   link handling.
3. **Single run.** There is no "get one run" endpoint, so the run page takes its summary from the
   runs list (a run older than the first pages shows mismatches without totals).
