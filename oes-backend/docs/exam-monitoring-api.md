# Webcam and audio monitoring during an exam

Module `exam-monitoring` (proctoring epic, sub-ticket 3). It lets the browser send periodic and
violation-triggered webcam snapshots of a running attempt. The server stores them privately,
analyzes them, and records what it finds as proctoring events linked to the snapshot. Reviewers
read the evidence of attempts in their tenant. Browser-reported audio activity is a proctoring
event (`POST /student/exam-attempts/:attemptId/proctor-events`, docs/exam-runner-api.md).

The ticket named only the admin exam endpoints (R20 to R22) and listed snapshot upload,
monitoring configuration, detection events and evidence review as gaps. The endpoints below fill
those gaps. They are new, not pre-existing.

## Settings: `exams.webcam-monitoring`

An organization or school setting. Every field is optional and merged over these defaults:

| Field | Default | Limits | Meaning |
|---|---|---|---|
| `enabled` | the exam's `proctoring_enabled` | boolean | Monitoring on or off |
| `snapshotIntervalSeconds` | 45 | 15–600 | Seconds between periodic snapshots |
| `maxImageWidth` | 640 | 160–1280 | Widest image the browser sends (it goes smaller on slow networks) |
| `imageQuality` | 0.7 | 0.3–0.95 | JPEG quality the browser starts from |
| `faceMatchIntervalSeconds` | 300 | 60–3600 | Minimum gap between face-match checks |
| `faceMatchThreshold` | 0.75 | 0.5–0.99 | Similarity below which a snapshot is a potential mismatch |
| `audio` | `OFF` | `OFF` \| `OPTIONAL` | OPTIONAL: the browser asks for the microphone; declining has no penalty |
| `audioSustainSeconds` | 8 | 3–60 | Seconds of continuous sound that count as talking or noise |
| `maxSnapshots` | 300 | 10–1000 | Snapshots kept per attempt; further ones are accepted and dropped |

The violation policy (count, flag-after, WARN / FLAG_FOR_REVIEW / FORCE_SUBMIT) stays the
proctoring policy captured on the attempt (docs/exam-submission-api.md).

## Student endpoints (`attempts:take`, STUDENT; the runner's `X-Exam-Session-Id` header)

The same ownership, running-state and session checks apply as for every runner call. Another
student's attempt returns 404 `ATTEMPT_NOT_FOUND`; a finished one returns 409 `ATTEMPT_NOT_ACTIVE`.

### GET `/api/v1/student/exam-attempts/:attemptId/monitoring`

Response `data`: `{ enabled, snapshotIntervalSeconds, maxImageWidth, imageQuality,
audio: { mode: "OFF"|"OPTIONAL", sustainSeconds } }`.

### POST `/api/v1/student/exam-attempts/:attemptId/snapshots`

Body (strict):
`{ snapshotId, capturedAt, trigger: "PERIODIC"|"VIOLATION", triggerEvent?, contentType, data, clientDetections? }`

- `snapshotId` matches `^[A-Za-z0-9_-]{8,64}$`. The browser chooses it once and reuses it on
  every retry.
- `data` is base64, at most 512,000 bytes once decoded. The type is checked by its magic bytes
  (JPEG, PNG or WebP) and must match `contentType`.
- `clientDetections` is `{ detector: "FACE_DETECTOR", faceCount }`: what an on-device detector
  saw. It is stored for the reviewer and never decides anything.

Processing:
1. A `snapshotId` the attempt already has is answered from the stored row (200,
   `duplicate: true`).
2. Past `maxSnapshots`, the snapshot is accepted and dropped (202, `recorded: false`).
3. The image goes to private object storage (`proctoring-snapshots/…`).
4. It is analyzed through the `faceAnalysis` integration port with a 10-second timeout. A failure
   or timeout stores the snapshot with analysis status `FAILED` and records no detection; the
   upload still succeeds.
5. When exactly one face is seen and `faceMatchIntervalSeconds` has passed since the last check,
   the face is compared through the `faceMatch` port with the selfie of the attempt's identity
   verification (docs/exam-identity-verification-api.md). If there is no selfie, the registered
   profile photo is used; if there is neither, the check is skipped.
6. Findings (faces below 0.6 detector confidence are not counted):

   | Finding | When | Confidence |
   |---|---|---|
   | `NO_FACE` | no face | 1 minus the best candidate's confidence |
   | `MULTIPLE_FACES` | 2 or more faces | the second face's confidence |
   | `FACE_TURNED_AWAY` | 1 face, turned away | the face's confidence |
   | `FACE_MISMATCH` | match score below threshold | 1 minus the score |

7. Each finding becomes a proctoring event linked to the snapshot (`snapshot_id`, `confidence`),
   but only when it starts a new episode. A finding the previous analyzed snapshot already showed
   continues its episode: three snapshots with no face make one NO_FACE event.

Response `data`: `{ snapshotId, recorded, duplicate, analysisStatus, detections: [{ type, confidence }],
violationCount, attemptStatus?: "FORCED_SUBMITTED" }`. Status 201 stored, 200 duplicate, 202
dropped. A body over 1 MiB is refused by the HTTP layer.

### How detections are graded

An automated detection is a signal for a reviewer, never proof of misconduct:
- `NO_FACE` and `MULTIPLE_FACES` were already violations (docs/exam-submission-api.md) and still
  are. They count toward the policy's `flagAfter` and `maxViolations`, so a FORCE_SUBMIT policy
  can end the exam on them. Organizations that do not want automated detections to end an exam
  should keep FLAG_FOR_REVIEW or WARN.
- `FACE_TURNED_AWAY` and `AUDIO_ACTIVITY` are `WARNING` signals and never counted.
- `FACE_MISMATCH` is `CRITICAL` (flagged for review) and never counted.

## Reviewer endpoints (`proctoring:read`: Organization, Portal and School Admin)

Scoped to the reviewer's organization, and to their school for a school admin. Another tenant's
attempt returns 404. Every read is audited (`proctoring.evidence.viewed`,
`proctoring.snapshot.viewed`).

### GET `/api/v1/proctor/exam-attempts/:attemptId/evidence`

Returns the attempt (exam, student, status, times), the captured policy, the server's
`violationCount` and two lists:
- `events`: every event with type, severity, `occurredAt` (clamped), `receivedAt` (server),
  `clientOccurredAt` (as the browser sent it), `confidence`, `snapshotId` and `details`.
- `snapshots`: every snapshot with capture and receipt times, trigger, analysis status, face
  count and confidence, face-match score, flags, review status, `imageAvailable` and
  `retentionUntil`.

### GET `/api/v1/proctor/exam-attempts/:attemptId/snapshots/:snapshotId/image`

The stored image (`Cache-Control: private, no-store`, sandboxed). Returns 404 once retention
deleted it.

Review decisions (clearing or confirming a flag) belong to the admin review console sub-ticket.

## Storage, retention and privacy

- Snapshot images are kept in private object storage only, never in the database, and are never
  returned to the student. Encryption at rest is the storage provider's (server-side encryption
  on the bucket); TLS covers transit.
- `retention_until` is set from the setting `proctoring.retention` (default 90 days for snapshots
  and events) when the row is written (`proctoring-events-api.md`, "Immutability and retention").
- The hourly job `proctoring-retention` deletes expired images (the row stays, with `purged_at`
  set, so the record of the detection remains until its own retention) and deletes expired events.
- Consent is part of the exam start (the instructions' consent step and the system check's camera
  permission). The browser shows its own camera indicator throughout.

## Schema (migration `202612190001_webcam_monitoring`)

- `proctoring_snapshots` gains `client_snapshot_id` (unique per attempt), `client_captured_at`,
  `capture_trigger`, `trigger_event`, `analysis_status`, `analysis_provider`, `face_confidence`,
  `face_turned_away`, `face_match_score` and `client_detections`. The existing `face_count`,
  `flags` (the findings), `review_status` and `retention_until` / `purged_at` are reused.
- `proctoring_events` gains `confidence` and the types `FACE_TURNED_AWAY`, `FACE_MISMATCH` and
  `AUDIO_ACTIVITY` (`snapshot_id` already existed).

## Providers

`faceAnalysis` and `faceMatch` are integration ports. Only mock adapters exist: the face analysis
mock always reports one face looking at the screen, and the face-match mock always matches.
**Real detection needs a provider decision** (a vendor, or a self-hosted model service) and a
live adapter. Until then the whole flow works end to end, but nothing is actually detected on the
server.
