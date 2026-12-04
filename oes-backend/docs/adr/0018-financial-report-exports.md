# 0018. Financial report exports: revenue rules, background jobs, existing data only

- Status: Proposed (2026-12-04). The points under "To confirm" in
  [financial-reports-api.md](../financial-reports-api.md) await finance and product sign-off.
- Context: the Organization Admin "Financial reports export" story (transaction reports,
  school-wise invoice summary, XLSX/CSV/PDF exports, scheduled reports).

## Context

The story asks for invoice, tax, discount, offline-payment, settlement and exam-cycle data. None
of it exists: payments live in `payments` and `payment_transactions` only (see ADR 0016). The
revenue dashboard already defines how these payments are filtered and summed. Exports can be
large, contain personal data, and must not block a request.

## Decision

1. **Existing data only** (product decision, 2026-12-04). Unrecorded columns are present but
   empty and flagged with `available: false` and a reason (`NO_TAX_DATA`, `NO_INVOICE_DATA`,
   `NO_SETTLEMENT_DATA`); files explain them in notes. The "school-wise invoice summary" becomes
   `SCHOOL_PAYMENT_SUMMARY`, clearly labelled as not invoices. The payment mode is the gateway
   method (online only). There is no exam-cycle filter.
2. **One source of figures.** The module reuses `organization-revenue` filters, formulas and
   repository queries through its `index.ts`, so the summary totals equal the revenue summary for
   the same filters.
3. **Asynchronous exports.** `financial_report_exports` rows are processed by a background job
   (`AppModule.jobs`), which claims them with `FOR UPDATE SKIP LOCKED`. Transactions are read in
   one REPEATABLE READ snapshot, in batches. Row limits are set per format. Failures are retried
   automatically, then manually.
4. **Explicit confirmation and idempotency**: the request requires `confirmed: true`; a
   `requestId`, or an identical open job, returns the existing job.
5. **Private files, short retention.** Object storage keys are never exposed. Downloads go through
   an authenticated endpoint that re-checks the organization and expiry (409/410). Files are
   deleted after 7 days, and the row is kept as history.
6. **Safe files.** CSV text cells are guarded against formula injection; XLSX writes strings, never
   formulas. Every format carries the same metadata and totals row.
7. **Access** is ORGANIZATION_ADMIN plus `organization-admin-dashboard:view`, `payments:read` and
   `reports:read` (no new permission). Exports are shared within the organization.
8. **Audit** of transaction previews and of every export lifecycle step, including downloads.
9. **Scheduled reports are not built.** They would create ordinary export rows on a schedule;
   see the API document.

## Consequences

- Reports are truthful today, and empty until payments are recorded.
- Adding invoices, taxes or settlements later means filling existing columns, not new reports.
- PDF is limited to Latin-1 text with the built-in font; XLSX and CSV are exact.
- The transaction report's refund column (lifetime refunded) differs from the dashboard's dated
  refunds. This is documented in the file and needs confirmation.
