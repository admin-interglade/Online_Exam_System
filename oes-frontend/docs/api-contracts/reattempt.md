# Level 1 re-attempt eligibility and re-registration (Student and Admin) - frontend notes

**Status:** built against the shared contract `oes-backend/docs/reattempt-api.md` (source of truth
for rules, reason codes and decisions). The backend is built in parallel; if a shape differs,
change `src/services/reattempt/reattempt-parsers.ts` and `src/types/reattempt.ts`.

Envelope `{ data }`, errors `{ error: { code, message, details[] } }`. The student is the session
(no student id, amount or attempt number is ever sent). "Level 1" is the level with `sequence = 1`;
the URL keeps the `level-1` segment. Paths are relative to `VITE_API_BASE_URL` (`.../api/v1`).

| Method    | Path                                                                         | Permission                        | Used by                                              |
| --------- | ---------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------- |
| GET       | `/student/exams/level-1/reattempt-eligibility`                               | `reattempt:use`                   | re-attempt page, dashboard card                      |
| GET       | `/student/exams/level-1/reattempt-cycles`                                    | `reattempt:use`                   | exam choice (shown when more than one)               |
| POST      | `/student/exams/level-1/reattempt/register` `{ examId }` + `Idempotency-Key` | `reattempt:use`                   | "Register for Next Attempt"                          |
| POST      | `/student/exams/level-1/reattempt/create-order` `{ examId }`                 | `reattempt:use`                   | continue / retry a payment                           |
| GET       | `/student/exams/level-1/reattempt/registration/:registrationId`              | `reattempt:use`                   | status after register, polling                       |
| GET       | `/student/exams/level-1/attempt-history`                                     | `reattempt:use` (assumed)         | exam history page                                    |
| GET / PUT | `/admin/exams/level-1/reattempt-rules` (`?examId&history=true`)              | `reattempt-rules:read` / `manage` | admin rules page                                     |
| POST      | `/payments/verify`                                                           | existing                          | confirms the registration after the gateway checkout |

Not called by the UI: `POST/DELETE /admin/exams/level-1/reattempt-grants` (no screen in this ticket).

## Rules the UI follows

- **Nothing is computed in the browser.** Eligibility, dates, fee, attempts used and remaining,
  and the attempt number come only from the server. The page shows `message` as sent and adds
  kind supporting copy per `reasonCode` (`content/reattempt-content.ts`). An unknown reason code
  still shows the server's message.
- `reasonCode` groups: `COOLING_PERIOD_NOT_COMPLETED` (date from `coolingPeriod.eligibleFrom`,
  `YYYY-MM-DD`), `MAX_ATTEMPTS_REACHED`, `ALREADY_QUALIFIED` (link to `ROUTES.STUDENT_LEVEL_2`),
  `ADMIN_APPROVAL_REQUIRED`, `NO_ELIGIBLE_CYCLE`, `ACTIVE_REGISTRATION_EXISTS` (the page shows
  that registration's status and the payment action), `NO_PREVIOUS_ATTEMPT`, `RESULT_NOT_PUBLISHED`.
- **Idempotency.** One `Idempotency-Key` (a UUID) is made per click-intent for an exam and reused
  for every retry until the server answers (409, 400 and 404 end the intent). A ref blocks a second
  call while one runs, so a double click sends one request.
- **Free** (`fee.free`): the button asks for confirmation, registers, and shows the confirmation
  once the server says `REGISTERED`. **Paid:** register, then the existing payment checkout opens
  with the returned `payment` (`paymentId`, `orderId`, `amount`, `currency`, `gatewayKey`), the
  gateway's report goes to the existing `POST /payments/verify`, and the page re-reads
  `GET .../registration/:id` (every 3 s while the server says `PENDING_PAYMENT`) until
  `REGISTERED`. The browser never decides a payment succeeded.
- `PAYMENT_FAILED` (or a closed payment window) shows a kind message and a retry that calls
  `create-order`. `409 REATTEMPT_NOT_ELIGIBLE` (`details[].issue` = reason code), `REGISTRATION_CLOSED`
  and `REGISTRATION_NOT_PAYABLE` refresh the page and show a short notice.
- **Checkout reuse.** The gateway lives in `features/payments`; other features reach it through
  `services/payments/gateway-port.ts` (the payments routes register a lazy loader), so no feature
  imports another. Verification and status use the existing `paymentService`.
- **History** shows score, result and rank only when `resultPublished`; otherwise "Result pending".
  The parser drops those fields for an unpublished row even if the server sends them.
- **Admin rules.** One form (max attempts 1-20, cooling 0-365, gap 0-365, cycle mode, fee, free
  toggle that disables and zeroes the fee, question reuse policy, fallback and limit,
  auto-eligible), optional exam scope in the URL (`?examId=`; there is no admin exam list service,
  so the exam is entered by ID), the active version with its `source` (`DEFAULT|LEVEL|EXAM`), the
  version history, a confirmation before save, field errors from 400 `details[].field`, and the
  server's `changed: false` shown as "No changes to save".

## Shapes the shared doc leaves open (assumed; read tolerantly)

- `GET /admin/.../reattempt-rules` returns the `RuleDto` as `data`, or `{ active }` / `{ rule }`.
  `?history=true` returns a list, or `{ history | versions | items }`, of `RuleDto`; the UI sorts
  by `version` descending. `PUT` returns the active rule (bare or `{ rule }`) with `changed` next
  to it (absent counts as changed).
- `fee.amount` and `reattemptFee` may be numbers or decimal strings; `fee.currency` is required.
- `payment` in the register answer and the create-order answer follows the registration-fee order
  (`paymentId`, `orderId` or `gatewayOrderId`, `amount`, `currency`, `gatewayKey`,
  `checkoutRequired` default true); create-order may nest it as `{ registrationId, payment }`.
- The PUT sends `reuseFallback: STRICT_EXCLUSION` and `limitedReuseCount: 0` whenever the limit
  does not apply (policy `ALLOW_REUSE`, or fallback `STRICT_EXCLUSION`).
- `lastAttempt`, `nextEligibleExam`, `fee`, `coolingPeriod` and `activeRegistration` may be `null`
  or absent; counts (`previousAttempts`, `maxAttempts`, `remainingAttempts`) are required.

## Pages

- `/app/student/reattempt` "Ready for another attempt?" (nav "Next attempt"), `features/reattempt/`.
- `/app/student/exam-history` "Exam history" (nav), `features/exam-history/`.
- `/app/exams/level-1/reattempt-rules` "Re-attempt rules" (nav; `reattempt-rules:read`, edit with
  `reattempt-rules:manage`), `features/reattempt-rules/`.
- Entry points: a card on the student dashboard (eligible, or "Your next attempt opens on <date>"),
  the Level 1 result page's "Register for re-attempt" link, and the improvement plan's re-attempt
  section, all pointing at `ROUTES.STUDENT_REATTEMPT`.
- The older `features/student-exam-result/pages/ReattemptPage.tsx` (`/app/student/exams/level-1/reattempt`)
  reads the same eligibility URL with the previous response shape; it is no longer linked and can be
  removed once this contract is live.
