# Runbook: certificate expiry

## Purpose
Renew TLS certificates (production domains, API, CDN and required integrations) before they expire.

## Symptoms
- A certificate expiry alert: 30 days (warning), 14 days (high), 7 days (critical).
- Browsers or integrations start failing with TLS errors after an expiry.

## Severity
Warning P3 at 30 days, P2 at 14 days, P1 at 7 days. An expired production certificate is P0
(students cannot reach the exam).

## Detection and alert references
`CertificateDaysRemainingWarning|High|Critical` (blackbox exporter `probe_ssl_earliest_cert_expiry`),
`CdnUnavailable`, the TLS check of the readiness checklist (`OPS_TLS_HOSTS`).

## Immediate checks
1. Which certificate/domain, expiry date and days remaining (the alert states them) and the
   responsible team.
2. Is it managed automatically (cloud certificate manager, ACME) and why did renewal not happen?
3. Is it a certificate we hold or a third party's (payment gateway, email provider)?

## Diagnostic commands and links
```
echo | openssl s_client -connect <host>:443 -servername <host> 2>/dev/null | openssl x509 -noout -dates -issuer -subject
```
Dashboard "OES / Infrastructure" (certificate panel).

## Mitigation
1. Renew through the managed service (re-validate DNS/HTTP challenge) or request a new certificate.
2. Deploy it to the load balancer/CDN/ingress; keep the private key in the secret store only.
3. For a third party's certificate, contact the provider through the approved channel.
4. If an exam is within 48 hours, treat a certificate at 7 days or less as urgent.

## Rollback / failover
Re-attach the previous (still valid) certificate if the new one breaks the chain.

## Communication
Notify the owning team at warning level; the incident channel only for critical/expired.

## Recovery validation
The probe shows more than 60 days; the full chain validates in a browser and with `openssl`;
HTTP/2, HSTS and the API calls from the web app work; the alert resolves.

## Escalation criteria
Escalate to the engineering lead at 7 days when renewal is not already scheduled.

## Post-incident actions
Fix automatic renewal, add the domain to the probe list and `OPS_TLS_HOSTS`, calendar reminders.
