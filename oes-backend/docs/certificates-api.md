# Certificates and scorecards: student download, public verification, admin management

Shared contract for backend AND frontend. Module `src/modules/certificates`, migration
`202612180001_certificates`. Envelopes `{ data }` / `{ data, meta: { pagination } }` / `{ error }`, session
cookie, UTC `Z` timestamps. Every PDF and link response is `Cache-Control: private, no-store`.

## Routes (under `/api/v1`)

| Method | Path                                            | Access                                                  | Purpose                                      |
| ------ | ----------------------------------------------- | ------------------------------------------------------- | -------------------------------------------- |
| GET    | `/student/exam-attempts/:attemptId/scorecard`   | STUDENT + `attempts:take`                               | Signed link to the official scorecard PDF    |
| GET    | `/student/certificates`                         | STUDENT + `results:read`                                | The student's certificates                   |
| GET    | `/student/certificates/:certificateId/download` | STUDENT + `results:read`                                | Signed link to one certificate PDF           |
| GET    | `/certificates/verify/:certificateNumber`       | public, rate limited (60 / 10 min / IP)                 | Minimal verification view                    |
| GET    | `/certificates/files/:token`                    | public, the signed token is the credential              | The PDF behind a signed link (see below)     |
| GET    | `/admin/certificate-templates`                  | ORGANIZATION_ADMIN / PORTAL_ADMIN + `certificates:read` | Templates (latest, or `includeHistory=true`) |
| POST   | `/admin/certificate-templates`                  | same + `certificate-templates:manage`                   | Create (version 1)                           |
| PUT    | `/admin/certificate-templates/:id`              | same + `certificate-templates:manage`                   | Edit (versions a used template)              |
| PATCH  | `/admin/certificate-templates/:id/status`       | same + `certificate-templates:manage`                   | `ACTIVE` / `INACTIVE`                        |
| GET    | `/admin/certificates`                           | same + `certificates:read`                              | List, filter, search                         |
| GET    | `/admin/certificates/:id`                       | same + `certificates:read`                              | Detail, history, signed PDF link             |
| POST   | `/admin/certificates/:id/regenerate`            | same + `certificates:manage`                            | New revision, or retry a failed generation   |
| PATCH  | `/admin/certificates/:id/status`                | same + `certificates:manage`                            | Revoke (`{ status: "REVOKED", reason }`)     |

`:certificateId` / `:id` / `:certificateNumber` are the public certificate number (`CERT-2026-7K3M9QX2BD`,
case-insensitive). Admins only see certificates of their own organization.

`/certificates/files/:token` is the only route that is not in the ticket. It exists because storage keys must
never reach the browser and the storage adapter cannot serve signed URLs of its own. Every `downloadUrl` the
other routes return points at it.

## Signed download links

- A link is `CERTIFICATES_PUBLIC_API_URL/certificates/files/<token>`, valid `CERTIFICATES_LINK_TTL_SECONDS`
  (default 300). The response carries `expiresIn` (seconds).
- The token is `base64url(payload).HMAC-SHA256`, where the payload is `{ kind, id, audience, exp }` and the key
  is derived from `COOKIE_SECRET`. It holds no storage path and no personal data.
- Results: 404 for a token that is malformed or tampered with, and 410 `DOWNLOAD_LINK_EXPIRED` once it has
  expired. The client then asks the issuing route for a new link; the frontend asks again on every click.
- A student link stops working as soon as the certificate is revoked. An admin link still serves revoked and
  superseded copies.
- The PDF is sent with `Content-Disposition: attachment; filename="certificate-<number>.pdf"` (or
  `scorecard-<number>.pdf`), `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.

## Student

**Scorecard.** It is served only for the student's own attempt with a PUBLISHED result. The ownership and
publication checks are those of `GET …/result`:

- 404 `ATTEMPT_NOT_FOUND` when the attempt is missing or not the student's.
- 409 `RESULT_NOT_PUBLISHED` before the result is published.
- 409 `RESULT_DOWNLOAD_UNAVAILABLE` when the organization has turned downloads off.

The scorecard is rendered once per `(attempt, result version)` with number `SC-YYYY-…` and stored. Later
requests reuse it, and a re-evaluated result gets a new scorecard. The 200 response is:

```json
{
  "attemptId": "…",
  "scorecardId": "SC-2026-…",
  "level": "LEVEL_1",
  "status": "AVAILABLE",
  "downloadUrl": "https://…/api/v1/certificates/files/…",
  "expiresIn": 300
}
```

**Certificates.** `GET /student/certificates` returns `StudentCertificate[]`, newest first. Each entry has
certificateId, certificateType, level, levelName, examName, examCycle, status, issuedAt and
`verificationUrl: "/verify/<number>"`. Status is GENERATING, ISSUED or REVOKED; superseded copies are not
listed.

Download returns `{ certificateId, downloadUrl, expiresIn }`. It fails with:

- 404 `CERTIFICATE_NOT_FOUND` when the certificate is not the student's (no existence leak).
- 409 `CERTIFICATE_NOT_ISSUED` while the certificate is GENERATING.
- 409 `CERTIFICATE_REVOKED` once it is revoked.

## Public verification

`GET /certificates/verify/:certificateNumber` returns only the following fields:

```json
{
  "valid": true,
  "certificateId": "CERT-2026-…",
  "certificateType": "LEVEL_1_QUALIFIED",
  "studentName": "Kavya Rao",
  "examName": "…",
  "examLevel": "Level 1",
  "examCycle": "2026-27",
  "issuedAt": "2026-12-12",
  "status": "VALID",
  "revokedAt": null,
  "supersededBy": null
}
```

- `valid` is true only for status `VALID`; REVOKED and SUPERSEDED give `valid: false`.
- The response never includes a contact, address, school, marks, rank, payment, account or answer field.
- An unknown or still-generating number gives 404 `CERTIFICATE_NOT_FOUND`.
- Abuse gives 429.
- The QR code on the PDF encodes only `CERTIFICATES_VERIFY_URL/<number>`.

## Issuing rules

- **Source.** Only PUBLISHED results are used. Rankings must be final: results still at `PENDING_RANKING`
  wait. The job `certificate-eligibility-sweep` (every 60 s, 100 results per run) records each handled
  evaluation in `certificate_result_checks`, so the sweep is idempotent.
- **Types.** The thresholds are organization setting `certificates.rules`; the defaults are interim and
  need sign-off.
  - `PARTICIPATION`: every published result at a level in `participationLevels` (default LEVEL_1..3).
  - `LEVEL_1_QUALIFIED` / `LEVEL_2_QUALIFIED`: the result's status is QUALIFIED at that level.
  - `LEVEL_3_WINNER`: Level 3 with overall rank ≤ `winnerMaxRank` (3).
  - `LEVEL_3_MERIT`: Level 3, not a winner, with rank ≤ `meritMaxRank` (10) or percentile ≥
    `meritMinPercentile` (90).
- **Uniqueness.** A certificate is unique on `(student, exam, type, result version, revision)`. The number is
  `CERT-YYYY-` followed by 10 random Crockford base32 characters (~50 bits, not guessable).
- **Generation.** Job `certificate-generation` renders the PDF with pdfkit, draws the QR as vectors and
  stores the file.
  - It retries up to 3 attempts, with back-off of 30 s·2ⁿ, then marks the job DEAD.
  - A job stuck for more than 10 minutes is released.
  - Admins see failures through `generation=FAILED` and retry them with regenerate.
  - The worker runs when `CERTIFICATES_WORKER_ENABLED` is true.
- **Snapshot.** Name, exam, level, cycle, rank, school and the template version are frozen on the
  certificate. A lost PDF is re-rendered from that snapshot with the original template version.

## Templates

- **Placeholders.** `{{studentName}} {{examName}} {{levelName}} {{examCycle}} {{rank}} {{schoolName}}
{{issueDate}}`.
- **Configuration.** The configuration is a strict object:
  - title, achievementText, rankText
  - showRank, showSchool, showQrCode
  - signatories (≤ 3, name + designation)
  - footerText
  - orientation (`LANDSCAPE` / `PORTRAIT`)
  - accentColor (`#RRGGBB`)
- **Active template.** At most one ACTIVE latest template exists per organization, type and level.
  Activating one deactivates the others, and the save result lists their ids in `deactivated`.
- **Editing.** PUT sends the `templateVersion` being edited (optimistic lock); 409
  `TEMPLATE_VERSION_CONFLICT` when that version is not the latest. A version that has never issued a
  certificate is edited in place. A used version is never changed: it is retired (INACTIVE, not latest) and
  version + 1 is created in the same family, with `versioned: true`.
- **Defaults.** The migration seeds seven ACTIVE version 1 templates per existing organization.

## Admin certificates

- **List filters.** `q` (number or student name), `level`, `examCycle`, `certificateType`, `status`,
  `generation=FAILED`, plus `page` / `pageSize`.
- **List entries.** Each entry includes the generation job state and `outdatedResult`, which is true when
  the result was re-evaluated after issue.
- **Detail.** Adds the result version, template and version, revocation details, the supersedes /
  supersededBy chain, `verificationUrl`, a signed `downloadUrl` and the event `history`.
- **Regenerate** (`{ reason }`, 3–500 characters) returns 202.
  - `RETRY`: the certificate is still GENERATING, so its job is re-queued.
  - `NEW_REVISION`: the certificate is ISSUED. A new certificate is created with a new number and the
    next revision. The old one becomes SUPERSEDED once the new one is issued.
  - 409 `CERTIFICATE_STATUS_CONFLICT` for a REVOKED or SUPERSEDED certificate, or when a revision is
    already pending.
- **Revoke** (`{ status: "REVOKED", reason }`). Allowed from ISSUED or GENERATING; queued jobs are
  cancelled. Revoking again gives 409 `CERTIFICATE_STATUS_CONFLICT`.
- **Audit.** Every template change, regeneration and revocation writes the audit log, and certificate
  changes also write `certificate_events`.

## Configuration

| Variable                                   | Default                        | Notes                            |
| ------------------------------------------ | ------------------------------ | -------------------------------- |
| `CERTIFICATES_PUBLIC_API_URL`              | `http://localhost:8080/api/v1` | https required in staging / prod |
| `CERTIFICATES_VERIFY_URL`                  | `http://localhost:5173/verify` | https required in staging / prod |
| `CERTIFICATES_LINK_TTL_SECONDS`            | 300                            |                                  |
| `CERTIFICATES_WORKER_ENABLED`              | true                           |                                  |
| `CERTIFICATES_VERIFY_RATE_LIMIT_MAX`       | 60                             | per IP per window                |
| `CERTIFICATES_VERIFY_RATE_LIMIT_WINDOW_MS` | 600000                         |                                  |

## To confirm

1. **Exam cycle.** It is derived from the publish date as an April–March academic year (`2026-27`), and
   should be replaced once exams carry a cycle of their own.
2. **Eligibility thresholds.** The defaults (winner ≤ 3, merit ≤ 10 or ≥ 90th percentile, participation at
   every level) need sign-off.
3. **Re-evaluation.** A re-evaluation after issue does not revoke certificates automatically; it only flags
   `outdatedResult`, and an admin decides whether to regenerate or revoke.
4. **Not built.** Logo and background image upload for templates, and extra scorecard fields on the
   result page (category, school and exam date appear only in the PDF).
5. **Old download route.** `GET …/result/download` still exists, but the frontend now uses the scorecard
   route.
