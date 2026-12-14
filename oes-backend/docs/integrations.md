# Third-party integration layer

## Ports and adapters

`src/integrations/index.ts` exposes `Integrations`: `email`, `sms` (incl. OTP delivery),
`storage`, `payments`, `identity`, `idempotency`. Modules depend on these interfaces only and get
them from `app.deps.integrations`. Today every port is a **mock** (`INTEGRATIONS_MODE=mock`):
nothing leaves the process, nothing is charged, no message is sent.

## Adding a live adapter (after approval)

1. Create `integrations/<port>/<vendor>-<port>-provider.ts` implementing the interface.
2. Add its settings to `env.schema.ts` (credentials from the secret store; https base URL).
3. Use `createHttpClient` (or the vendor SDK configured with the same timeouts/retries, if
   approved). Map every vendor error to `ProviderError`.
4. Validate every response with a zod schema. Never trust a provider's payload shape.
5. Add `live` to `INTEGRATIONS_MODE` and select the adapter in `createIntegrations`.
6. Contract tests run against the vendor sandbox. Unit tests use the mock or a stubbed `fetchImpl`.

## Shared HTTP client guarantees

HTTPS only · TLS verification · per-attempt timeout (`OUTBOUND_HTTP_TIMEOUT_MS`) · bounded
retries (`OUTBOUND_HTTP_MAX_RETRIES`) with full-jitter backoff on network/timeout/429/502/503/504,
only for idempotent methods or requests with `idempotencyKey` · honours `Retry-After` ·
forwards `X-Request-Id` and `X-Correlation-ID` · no redirects · logs method/host/path/status/duration only ·
normalized `ProviderError` (`kind`, `retryable`, `status`) · 502 `UPSTREAM_ERROR` to clients.

## Webhooks

1. Scoped raw-body parser on the webhook route (signatures cover the exact bytes).
2. Verify the signature with the vendor scheme or `verifyHmacSignature` (HMAC-SHA256 over
   `<timestamp>.<body>`, constant-time compare, ±5 min tolerance).
3. `idempotency.claim('<provider>', eventId, ttl)`. On `duplicate`, return 200 with no side effects.
4. Process in a transaction, or enqueue. Return 2xx quickly. On failure, `release` and return 5xx so the provider retries.
5. Webhook routes skip the session/CSRF path (no cookie) but must not skip signature checks.
   Restrict by provider IP ranges when they publish them.

## Outbound idempotency

Anything that sends money or messages carries an idempotency key derived from our own record
(e.g. `payment:<orderId>`), so retries (ours or the user's) never double-charge or double-send.
Client-facing `POST`s that trigger these accept an `Idempotency-Key` header.
