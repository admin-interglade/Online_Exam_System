# Pre-exam identity verification (Student)

Extends [exam-instructions-api.md](exam-instructions-api.md) (same envelopes, session cookie and
exam visibility). Shared contract for the backend and the frontend. Routes are under `/api/v1`.
The server is the only authority: it compares the selfie, applies the threshold and the policies,
and `POST /student/exams/:examId/start` enforces the result. The browser shows what it is told
and never computes a score or an outcome.

## Decisions (confirm with the business)

1. **When it is required.** Built-in default: verification is required exactly when the exam has
   `proctoring_enabled`. An organization can override every field with the system setting
   `exams.identity-verification` (strict JSON, all fields optional, merged over the defaults;
   saved through the settings API, no deployment):

   | Field                   | Values                                                        | Default              |
   | ----------------------- | ------------------------------------------------------------- | -------------------- |
   | `required`              | boolean                                                       | `proctoring_enabled` |
   | `idCard`                | `NOT_REQUIRED\|OPTIONAL\|REQUIRED`                            | `NOT_REQUIRED`       |
   | `faceMatchThreshold`    | 0.5 to 0.99                                                   | `0.8`                |
   | `onMismatch`            | `ALLOW_WITH_REVIEW\|BLOCK`                                    | `ALLOW_WITH_REVIEW`  |
   | `onMissingProfilePhoto` | `ALLOW_WITH_REVIEW\|BLOCK`                                    | `ALLOW_WITH_REVIEW`  |
   | `onServiceUnavailable`  | `ALLOW_WITH_REVIEW\|BLOCK`                                    | `ALLOW_WITH_REVIEW`  |
   | `maxSubmissions`        | 1 to 20 (selfies, and separately ID card images, per sitting) | `5`                  |

   There is no per-exam override yet (the admin exam API `GET/POST/PUT /admin/exams` has no
   identity fields).

2. **Devices.** Webcam and microphone requirements stay where they are: `technicalRequirements`
   of `GET /instructions` (`REQUIRED | OPTIONAL | NOT_REQUIRED`, derived from proctoring, setting
   `exams.system-requirements`). The browser's system check asks for them. The server cannot
   verify device permissions; it enforces the selfie, which needs a working camera.
3. **Face matching** goes through the `faceMatch` integration port
   (`src/integrations/face-match`). **Only a mock exists**: it does not look at the images and
   returns a score of 0.92 for every comparison. A live vendor must be chosen and added as an
   adapter before production; until then every selfie with a profile photo is "verified".
4. **Reviewable outcomes never block by default.** A mismatch, a missing profile photo or an
   unavailable service is recorded, flagged for review (`reviewStatus: PENDING`), and the student
   may start unless the matching policy is `BLOCK`. A reviewer's decision (`CLEARED` or
   `REJECTED`) wins over the automatic outcome. Reviewer endpoints are not built yet (the
   proctoring review console is a separate ticket); the data model and the gate already
   support them.
5. **An ID card image is evidence only.** It is stored and linked to the attempt with
   `documentStatus: NOT_VERIFIED`. No document check exists.
6. **Retention**: 90 days (`retention_until`), like other proctoring data. No purge job yet.

## Statuses

`PENDING` (no selfie yet) · `IN_PROGRESS` (a selfie is being compared) · `VERIFIED` (score ≥
threshold) · `MISMATCH` (score < threshold; review) · `FAILED` (no usable face; take it again) ·
`MANUAL_REVIEW` (`reason` `NO_PROFILE_PHOTO` or `SERVICE_UNAVAILABLE`; review).
`reason` ∈ `BELOW_THRESHOLD | NO_FACE_DETECTED | NO_PROFILE_PHOTO | SERVICE_UNAVAILABLE | null`.
A provider error, a timeout (15 s) or a score outside 0..1 is `SERVICE_UNAVAILABLE`, never a
success.

## GET `/student/exams/:examId/identity-verification`

Role `STUDENT`, permission `exams:read`. 404 for an unknown, other-organization or draft exam.
`Cache-Control: private, no-store`. Response `data`:

```json
{
  "examId": "uuid",
  "required": true,
  "policy": {
    "idCard": "OPTIONAL",
    "onMismatch": "ALLOW_WITH_REVIEW",
    "onMissingProfilePhoto": "ALLOW_WITH_REVIEW",
    "onServiceUnavailable": "ALLOW_WITH_REVIEW",
    "maxSubmissions": 5
  },
  "profilePhotoAvailable": true,
  "status": "MISMATCH",
  "reason": "BELOW_THRESHOLD",
  "message": "Your selfie did not clearly match your registered photo and has been sent for review. You can still start the exam.",
  "faceMatchScore": 0.41,
  "reviewStatus": "PENDING",
  "completedAt": "…Z",
  "selfie": { "submissions": 1, "maxSubmissions": 5, "canSubmit": true, "lastSubmittedAt": "…Z" },
  "idCard": {
    "requirement": "OPTIONAL",
    "submitted": false,
    "submittedAt": null,
    "documentStatus": "NOT_SUBMITTED",
    "canSubmit": true
  },
  "gate": { "canStart": true, "blockers": [] },
  "serverTime": "…Z"
}
```

- `gate` is the decision `POST /start` makes. Blocker codes: `IDENTITY_NOT_VERIFIED`,
  `IDENTITY_IN_PROGRESS`, `IDENTITY_RETAKE_REQUIRED`, `IDENTITY_REVIEW_REQUIRED`,
  `IDENTITY_REJECTED`, `ID_CARD_REQUIRED`.
- While an attempt is running, the verification it was started with is shown and
  `gate.canStart` is true (resuming is not gated).
- No image, storage key or threshold is ever returned.

## POST `/student/exams/:examId/identity-verification/selfie`

Role `STUDENT`, permission `attempts:take`. Strict body:

```json
{ "submissionId": "SELFIE-6f1c…", "contentType": "image/jpeg", "data": "<base64>" }
```

- `submissionId`: 8 to 64 of `[A-Za-z0-9_-]`, new per captured picture. Repeating it returns the
  current state and stores or compares nothing again.
- `contentType` ∈ `image/jpeg | image/png | image/webp`; the file's magic bytes must agree.
  128 bytes to 512,000 bytes of image (the body stays under the 1 MiB limit). Else 400.
- Refused: 409 when verification is not required, a selfie is being compared, the student is
  already verified (or a reviewer decided), the exam is closed, or an attempt is already
  running; 403 `NOT_ELIGIBLE` without a confirmed registration; 429 `RATE_LIMITED` after
  `maxSubmissions`; 503 when the image could not be stored (nothing recorded).
- Flow: claim the verification (one comparison at a time) → store the image in private object
  storage → read the registered profile photo → compare → record status, score, threshold,
  provider, review status and server time, plus an evidence row with the SHA-256 → return the
  same object as GET. Audited as `exam-identity.selfie.verified` (status, reason, score,
  threshold, provider, image hash; never the image).

## POST `/student/exams/:examId/identity-verification/id-card`

Same body and checks. 409 when `idCard` is `NOT_REQUIRED`. Stores the image as `ID_CARD`
evidence with `document_status = NOT_VERIFIED`; the latest one counts. Audited as
`exam-identity.id-card.submitted`.

## POST `/student/exams/:examId/start` (amended)

After every eligibility check passes and before the attempt is created, under the same lock, the
identity gate is evaluated. A blocked start is 403 `EXAM_NOT_ELIGIBLE` with `details` entries
`{ field: "IDENTITY_VERIFICATION" | "ID_CARD", issue }`, audited as
`exam-attempts.start.refused`. When the attempt is created, the open verification and its
evidence are linked to it (`attempt_id`). Resuming a running attempt is not gated.

## Storage

Migration `202612170001_exam_identity_verification`:

- `exam_identity_verifications`: organization, student, exam, `attempt_id` (null until start;
  unique when set), status, reason, `face_match_score numeric(5,4)`, `threshold`, provider,
  selfie and ID card submission counts, `in_progress_since`, `completed_at`, review status /
  reviewer / time / note, `retention_until`. One open (unlinked) row per student and exam.
- `exam_identity_evidence`: verification, type (`SELFIE | ID_CARD`), `submission_id` (unique per
  verification and type), private storage key, content type, size, SHA-256, `document_status`,
  server capture time, `retention_until`, `purged_at`.

## Not built

A live face-matching adapter, reviewer endpoints and screens, a per-exam configuration in the
admin exam API, a retention purge job, liveness detection, and document authentication.
