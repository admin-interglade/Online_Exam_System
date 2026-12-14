# Runbook: payment gateway failure

## Purpose
Handle a failing or unreachable payment gateway without losing or falsifying payments.

## Symptoms
- Payment success rate drops; gateway timeouts or 5xx rise.
- Webhooks stop arriving; transactions stay `PENDING`.
- Students report charged-but-not-registered or checkout errors.

## Severity
P1 (P0 if the payment deadline of an open registration closes within hours and no workaround exists).

## Detection and alert references
`PaymentGatewayUnavailable`, `PaymentFailureRate*`, `PaymentPendingCount*`, `PaymentGatewayLatency*`,
`PaymentWebhookFailureRate*`, `PaymentRefundFailureRate*`, `ExternalErrorRate*` (provider = gateway).

## Immediate checks
1. Gateway status page and your account dashboard: is it an external incident?
2. Payment API latency and the gateway request latency (`payment_gateway_duration_ms`).
3. Gateway error categories in the logs (`component:payment`, no card data is ever logged).
4. Webhook delivery: gateway dashboard delivery log vs `POST .../payments/webhook` responses.
5. Recent deployments or configuration changes (keys, webhook secret, IP allow-list).
6. The payment and notification queues: stuck messages delay confirmation emails.

## Diagnostic commands and links
- Dashboard "OES / Business" (payment success rate) and "Queue and Workers".
- Logs: `correlationId` of a failed payment attempt; the trace shows the gateway span.
- Admin portal → Payments → reconciliation for the affected period.

## Mitigation
1. Confirm whether the failure is external. If so, keep transactions **pending**; tell students to
   wait, not to pay again.
2. **Do not manually mark payments as successful.** A payment is paid only after gateway
   verification (signature check and gateway fetch).
3. Retry only through the gateway-supported mechanism (the reconciliation job or the admin "verify
   payment" action); never replay webhooks by hand against production without the signature.
4. If our configuration is wrong (keys, webhook secret), fix it through the secret store and restart.
5. Extend the registration deadline through the normal admin procedure if the outage spans it.

## Rollback / failover
Roll back a release that changed payment code. There is no second gateway: fail over only if one is
contractually configured.

## Communication
Support team: a canned message ("your payment is being verified; do not pay again"). Finance: the
period of impact for reconciliation.

## Recovery validation
Make a small test payment (sandbox or a finance-approved real one): create → pay → signature
verified → webhook processed → student payment status updated → receipt generated. Run
reconciliation for the outage window and clear every `PENDING`/mismatch (see
[admin payments docs](../admin-payments-api.md)).

## Escalation criteria
Escalate to the engineering lead if pending payments exceed the approved threshold for more than
30 minutes, if money may be held without registration, or if the gateway needs a contract-level contact.

## Post-incident actions
Reconcile, refund duplicates through the refund workflow, review gateway timeouts/retries, update
alert thresholds, record the incident.
