# Financial reports API

Backend module `src/modules/financial-reports` (prefix
`/api/v1/organization-admin/financial-reports`). An Organization Admin previews and exports
payment reports for every school of the organization as XLSX, CSV or PDF. Decision record:
[ADR 0018](adr/0018-financial-report-exports.md). Frontend:
`/app/organization-admin/financial-reports` (`features/financial-reports/`, nav "Financial
reports").

Figures reuse the revenue dashboard's filters, formulas and queries (the `organization-revenue`
module, [organization-revenue-api.md](organization-revenue-api.md)), so a report and the dashboard
agree for the same filters. Rules marked **To confirm** await finance or business sign-off.

## Access

Every endpoint requires role `ORGANIZATION_ADMIN` and the permissions
`organization-admin-dashboard:view`, `payments:read` and `reports:read`. The organization comes
from the session and is never accepted as input. School-scoped sessions get 403. A `schoolId`
or `categoryId` from another organization is rejected with 400. Unknown query or body fields
are rejected with 400 (strict schemas).

Exports belong to the organization: **every Organization Admin of the organization sees and can
download every export**, with the requester's name shown (**To confirm**). Another
organization's export answers 404.

## Report types

| Type                     | Rows                                    | Notes                                                                              |
| ------------------------ | --------------------------------------- | ---------------------------------------------------------------------------------- |
| `TRANSACTIONS`           | one per payment in the period           | Status filter available; paginated preview                                         |
| `SCHOOL_PAYMENT_SUMMARY` | one per school, plus "no school" if any | Replaces the "school-wise invoice summary": **payments, not invoices** (see below) |

Unrecorded columns are listed with `available: false`, a reason and a message. In files they are
left blank and explained in a note, never written as zero.

| Column (report)                                                                         | Reason code          |
| --------------------------------------------------------------------------------------- | -------------------- |
| Tax amount (both)                                                                       | `NO_TAX_DATA`        |
| Invoice reference (transactions); invoice number, amount, outstanding, status (summary) | `NO_INVOICE_DATA`    |
| Settlement reference (transactions)                                                     | `NO_SETTLEMENT_DATA` |

The payment mode is always `ONLINE`, and the gateway method (upi, card, …) is the "payment
method". Offline payments are not recorded (`filters.paymentModeOffline`). The exam cycle filter
is not available (`filters.examCycle`). Scheduled reports are not enabled (`scheduling`).

### Figures

- **Transaction date**: `coalesce(paid_at, created_at)`. The period, sort and "Transaction date"
  column use it.
- **Paid amount**: the amount for collected payments (SUCCEEDED, PARTIALLY_REFUNDED, REFUNDED),
  otherwise 0.00.
- **Refund amount** (transactions): the payment's lifetime `amount_refunded`, i.e. everything
  refunded so far. **Net** = paid − refunded. The dashboard instead counts refunds on their
  refund date; the report says so in a note (**To confirm**).
- **School summary**: `gross`, `refunds` and `net` follow the revenue dashboard exactly (refunds by
  refund date), so its totals equal `/organization-admin/revenue/summary`. It also gives payment
  count and total, pending (CREATED, PENDING) and failed (FAILED, CANCELLED) counts and amounts.
- One currency per report; amounts are 2-place decimal strings.

## Filters

`from`, `to` (YYYY-MM-DD in the organization's time zone, both or neither, at most 366 days;
default: the last 30 days), `currency` (default: the most used), `purpose` (`REGISTRATION_FEE`
default, `EXAM_FEE`, `ALL`), `schoolId`, `categoryId` (uuid or `UNASSIGNED`) and `method`.
`TRANSACTIONS` also takes `status`.

Sort is `field` or `-field`, comma separated:

- transactions: `transactionDate`, `amount`, `schoolName`, `status`, `studentName`; default
  `-transactionDate`;
- summary: `schoolName`, `gross`, `net`, `refunds`, `collectedCount`, `pendingAmount`; default
  `schoolName`.

## Endpoints

| Method | Path                    | Purpose                                                                                        |
| ------ | ----------------------- | ---------------------------------------------------------------------------------------------- |
| GET    | `/options`              | Filter options, report types with columns and availability, formats with row limits, retention |
| GET    | `/transactions`         | Preview: `items`, `page`, `totals` of **all** matching rows, `columns`. Audited                |
| GET    | `/school-summary`       | Preview: `items`, `totals`, `columns`, `invoices` (always unavailable)                         |
| POST   | `/exports`              | Start an export. 202 for a new job; 200 when an existing job is returned                       |
| GET    | `/exports`              | The organization's 50 most recent exports                                                      |
| GET    | `/exports/:id`          | One export                                                                                     |
| POST   | `/exports/:id/retry`    | Queue a FAILED export again (202). 409 otherwise, and for `TOO_MANY_ROWS`                      |
| GET    | `/exports/:id/download` | The file (`attachment`, `no-store`, `nosniff`). 409 not ready, 410 expired, 404 other org      |

`POST /exports` body:

```json
{
  "reportType": "TRANSACTIONS",
  "format": "XLSX",
  "filters": { "from": "2026-11-01", "to": "2026-11-30", "status": "SUCCEEDED" },
  "sort": "-transactionDate",
  "confirmed": true,
  "requestId": "1b4e…-uuid"
}
```

`confirmed: true` is required: the UI shows a confirmation step first. The stored filters are
the **resolved** ones (explicit period and currency), so a retry produces the same report.

Idempotency:

- The same `requestId` from the same admin returns the first job (200).
- The same request while an identical job is still QUEUED or PROCESSING also returns that job
  (200).

Export fields: `id`, `reference` (job id shown to people, e.g. `FR-1001`), `reportType`, `format`,
`status`, `progress` (0–100), `filters`, `period`, `requestedBy {id, name}`, `requestedAt`,
`startedAt`, `completedAt`, `expiresAt`, `rowCount`, `fileName`, `sizeBytes`, `retryCount`,
`error {code, message}`, `downloadAvailable`, `canRetry`.

## Export jobs

Statuses: `QUEUED → PROCESSING → COMPLETED → EXPIRED`, or `FAILED`.

- The `financial-report-exports` background job (`AppModule.jobs`) claims one QUEUED row at a
  time with `FOR UPDATE SKIP LOCKED`. It also reclaims a row stuck in PROCESSING for 10 minutes.
- Transactions are read inside one REPEATABLE READ transaction, in batches of 1000, so the rows
  and totals of a file are consistent.
- Row limits: XLSX 50,000, CSV 100,000, PDF 2,000. A larger report fails with `TOO_MANY_ROWS`
  (narrow the filters; it cannot be retried).
- An unexpected error requeues the job. After 3 attempts it fails with `GENERATION_FAILED`, which
  can be retried. Filters that became invalid fail with `INVALID_FILTERS`.
- Files go to private object storage under
  `<org>/financial-report-exports/<id>-<retry>.<ext>`, with size and SHA-256 recorded.
- Files are kept for **7 days** (**To confirm**). After that the API answers 410, and when the
  queue is idle the job deletes the file and marks the row EXPIRED. The row stays as history.

File name: `financial-<transactions|school-payment-summary>-<from>_<to>-<reference>.<ext>`.

### File contents

Every format has:

- a title, and for the summary a "not an invoice report" subtitle;
- report information: organization, job id, period and time zone, fee type, currency, filters,
  sort, generation time, row count;
- notes for unrecorded columns and the rules above;
- the header row, the data rows, and a **totals row** (same totals as the preview).

Format details:

- **CSV**: UTF-8 with BOM, CRLF. Text cells starting with `=`, `+`, `-`, `@`, tab or CR get a
  leading `'` (formula injection guard). Money and counts are never altered.
- **XLSX**: sheet "Report"; money as numbers with format `#,##0.00`; text always as string cells,
  never formulas; frozen header and autofilter.
- **PDF**: landscape A4 (A3 for transactions); the header row repeats on every page; the footer
  has the title and "Page n of m". It uses the built-in Helvetica, so text outside Latin-1 is not
  rendered faithfully (XLSX and CSV keep it exactly).

## Audit

| Action                                     | When                                                |
| ------------------------------------------ | --------------------------------------------------- |
| `financial-reports.transactions.previewed` | transaction preview (lists students)                |
| `financial-reports.export.requested`       | new export job                                      |
| `financial-reports.export.retried`         | failed job queued again                             |
| `financial-reports.export.completed`       | file written (row count, size, SHA-256 in metadata) |
| `financial-reports.export.failed`          | job failed (error code)                             |
| `financial-reports.export.downloaded`      | file served                                         |

## Errors

The standard envelope applies, `{ error: { code, message, correlationId } }`:

| Status | Codes / cases                                                                       |
| ------ | ----------------------------------------------------------------------------------- |
| 400    | validation (unknown fields, bad period, other organization's school, not confirmed) |
| 401    | not signed in                                                                       |
| 403    | wrong role or missing permission, or a school-scoped session                        |
| 404    | export not found in this organization                                               |
| 409    | `EXPORT_NOT_READY` (download before COMPLETED); retry of a job that is not FAILED   |
| 410    | `EXPORT_EXPIRED` (retention passed, or the file was deleted)                        |

## Scheduled reports (not built)

Scheduled reports were not approved. They would plug in as:

- a `financial_report_schedules` table (organization, report type, format, filters, cadence,
  recipients);
- a job that inserts ordinary `financial_report_exports` rows when a schedule is due, so
  generation, limits, retention and audit stay as above;
- delivery as an in-app notification with a link to the authenticated download, never the file
  attached to an email.

`options.scheduling` reports `SCHEDULING_NOT_ENABLED` until then.

## To confirm

1. All Organization Admins of an organization see each other's exports.
2. 7-day retention and the per-format row limits.
3. The transaction report's refund column is the lifetime refunded amount, not refunds in the
   period.
4. The "school-wise invoice summary" is delivered as a payment summary until invoices exist.
