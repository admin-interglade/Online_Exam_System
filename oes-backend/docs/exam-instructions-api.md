# Exam instructions, declaration and system check (Student)

Extends [exam-eligibility-api.md](exam-eligibility-api.md) (read it first; same envelopes,
session cookie, roles and messages). Shared contract for the backend AND the frontend. Routes are
under `/api/v1`. Final authorization is always the server's: nothing here replaces the checks of
`POST /student/exams/:examId/start`, and a recorded system check never makes a student eligible.

## Decisions (confirm with the business)

1. **Declaration version `1.0`.** `EXAM_CONSENT_VERSION` becomes the string `"1.0"` (the
   eligibility contract's example `"1"` is replaced everywhere: `consentVersion` in the
   eligibility response, `exam_consents.consent_version`, the declaration below). The declaration
   text belongs to the version; the server returns it in the instructions so a text change is a
   version change.
2. **What is configurable.** The requirements the browser checks against come from the server, never
   from frontend constants: built-in defaults in code, optionally overridden per organization by the
   system setting `exams.system-requirements` (a JSON object matching the schema below; saved
   through the settings API, no deployment). Webcam/microphone/fullscreen default to `REQUIRED`
   when the exam has `proctoring_enabled`, else `OPTIONAL` (fullscreen) / `NOT_REQUIRED`
   (webcam, microphone).
3. **Instructions come from the exam's template version** (`exams.template_version_id`, ADR 0020):
   sections, questions, marks, negative marking, passing percentage and navigation mode. An exam
   without a template falls back to the exam row (`duration_minutes`, `total_marks`,
   `pass_marks`) and `sectionList: []`, `sections: 0`, `totalQuestions: null`. Answers, keys and
   explanations are never returned.
4. **The system check is advisory.** The browser runs the checks; the server only stores what was
   reported (it cannot verify them) and never uses it to authorize. Start does not require a
   recorded check.

## GET `/student/exams/:examId/instructions`

Role `STUDENT`, permission `exams:read`. Same exam visibility as the eligibility endpoint (404
for an unknown, other-organization or DRAFT exam; never 403 for ineligibility: the eligibility
result is embedded). `Cache-Control: private, no-store`. Response `data`:

```json
{
  "examId": "uuid",
  "examName": "Level 1 Junior 2027",
  "level": "LEVEL_1",
  "levelName": "Level 1",
  "mode": "ONLINE",
  "durationMinutes": 45,
  "sections": 7,
  "totalQuestions": 35,
  "sectionList": [
    { "position": 1, "name": "Arithmetic", "questionCount": 5, "durationMinutes": null }
  ],
  "markingScheme": {
    "totalMarks": 35,
    "marksPerQuestion": 1,
    "negativeMarking": false,
    "negativeMarksPerWrongAnswer": null
  },
  "passing": { "overallPercentage": 40 },
  "navigation": {
    "mode": "FREE",
    "summary": "You can move between questions and sections in any order."
  },
  "submissionRules": [
    "The exam is submitted automatically when the time ends.",
    "You cannot change answers after you submit."
  ],
  "instructions": [
    "Read each question carefully.",
    "Do not refresh or close the browser during the exam."
  ],
  "technicalRequirements": {
    "supportedBrowsers": [
      { "name": "Chrome", "minVersion": 100 },
      { "name": "Edge", "minVersion": 100 },
      { "name": "Firefox", "minVersion": 100 },
      { "name": "Safari", "minVersion": 15 }
    ],
    "minimumScreen": { "width": 1024, "height": 768 },
    "webcam": "REQUIRED",
    "microphone": "REQUIRED",
    "fullscreen": "REQUIRED",
    "internet": {
      "maxLatencyMs": 800,
      "warnLatencyMs": 300,
      "minDownloadMbps": 1,
      "speedTest": false,
      "speedTestBytes": 65536
    }
  },
  "proctoring": {
    "enabled": true,
    "summary": "Your webcam and microphone must stay on during the exam."
  },
  "declaration": {
    "version": "1.0",
    "text": "I have read and understood the exam instructions and confirm that I am ready to start the examination under the stated rules."
  },
  "eligibility": {
    "…the same object as GET /eligibility (eligible, checks, attempt, consentVersion, serverTime…)": null
  }
}
```

- `sections` = number of template sections, `totalQuestions` = their question counts summed;
  `marksPerQuestion` is the common value, or `null` when sections differ (then show the section
  list). `passing.overallPercentage` is `null` when the template has none (hide it).
  `negativeMarksPerWrongAnswer` only when `negativeMarking` is true.
- `webcam | microphone | fullscreen` ∈ `REQUIRED | OPTIONAL | NOT_REQUIRED`; `internet` has
  `maxLatencyMs` (above it: FAILED), `warnLatencyMs` (above it: WARNING), `minDownloadMbps`
  (null = not checked), `speedTest` (whether the controlled speed test is requested) and
  `speedTestBytes` (≤ 131072).
- `eligibility` is exactly the `data` of the eligibility endpoint (so one call renders the page).
  It is computed with the same rules; **the consent check still fails until the declaration is
  recorded**.
- Setting `exams.system-requirements` (strict JSON, every field optional, merged over the
  defaults): `supportedBrowsers[]`, `minimumScreen`, `webcam`, `microphone`, `fullscreen`,
  `internet {…}`.

## POST `/student/exams/:examId/consent` (amended)

Body `{ "consentAccepted": true, "consentVersion": "1.0" }` (strict). `consentVersion` is
optional for older clients, but when sent it must equal the current declaration version,
otherwise **409 `CONFLICT`** with `details: [{ field: 'consentVersion', issue: 'The declaration
was updated. Reload the page and read it again.' }]`. The response `data` is `{ "consentRecorded":
true, "consentVersion": "1.0", "recordedAt": "…Z", "acceptedAt": "…Z" }` (both names hold the
same server instant). Everything else as in the eligibility contract (idempotent, server time).

## POST `/student/exams/:examId/system-check`

Role `STUDENT`, permission `attempts:take`; same exam visibility. Strict body:

```json
{
  "checkSessionId": "CHECK-1001",
  "results": [
    {
      "check": "BROWSER",
      "status": "PASSED",
      "message": "Supported browser detected.",
      "details": { "browser": "Chrome", "version": "156" }
    }
  ]
}
```

- `checkSessionId`: 8 to 64 characters of `[A-Za-z0-9_-]`, chosen by the browser once per run of
  the checks.
- `results`: 1 to 12 entries, **at most one per check**. `check` ∈ `BROWSER | WEBCAM |
MICROPHONE | INTERNET | SCREEN_RESOLUTION | FULLSCREEN`; `status` ∈ `CHECKING | PASSED |
WARNING | FAILED | NOT_REQUIRED` (CHECKING is refused: only finished results are stored);
  `message` optional ≤ 300 chars; `details` optional object of at most 10 scalar values (string
  ≤ 100 chars, finite number, boolean; no nesting) and ≤ 1 KB in total. Unknown fields are 400.
- Server side: stores one `exam_system_checks` row per (student, exam, checkSessionId) with the
  results as sent, the **server** time, the IP and the user agent, and `overall_status`: `FAILED`
  if any result is FAILED, else `WARNING` if any is WARNING, else `PASSED` (NOT_REQUIRED counts
  as passed). **Idempotent**: repeating the same session id returns the stored row (200) and
  stores nothing again (201 the first time).
- Response `{ "data": { "recorded": true, "checkSessionId": "CHECK-1001", "overallStatus":
"PASSED", "recordedAt": "…Z" } }`. 404 unknown/draft exam, 401, 403 non-student, 400 invalid
  names/statuses/shape. Audited (`exam-attempts.system-check.recorded`). A student may record
  at most 30 runs per exam per hour (429 `RATE_LIMITED`).
- It never changes eligibility and `start` does not require it.

## GET `/system/health/connectivity` (public, tiny)

`/api/v1/system/health/connectivity`: no session needed (the browser test also runs before
sign-in checks matter). Returns `{ "data": { "ok": true, "serverTime": "…Z" } }` and nothing about
the infrastructure. `Cache-Control: no-store`, CORS as the rest of the API, rate limited per
address (60 per minute). Used by the browser for latency (round trip of a tiny response).

## GET `/system/health/connectivity/payload?size=65536`

The controlled speed test: returns `size` bytes (default 65536, 1 to 131072; larger is 400) of
random, incompressible data as `application/octet-stream` with `Cache-Control: no-store` and
`Content-Encoding: identity`, so the browser can time it. Same rate limit (shared with the tiny
endpoint). Never used unless `technicalRequirements.internet.speedTest` is true.

## Storage

Migration `202612110002_exam_system_checks`: `exam_system_checks` (id, organization_id,
student_id → student_profiles, exam_id → exams, check_session_id varchar(64), overall_status,
results jsonb, ip, user_agent, created_at; unique (student_id, exam_id, check_session_id); index
(exam_id, created_at)). `exam_consents.consent_version` is a plain string already (no change).

## Not built

Proctoring itself (webcam/microphone streaming during the exam), enforcing fullscreen during the
exam, an admin screen for the system requirements (the settings API is enough), and using the
recorded checks in any report.

## Changes during implementation

- **Duration** is the exam row's `duration_minutes` (what the attempt deadline uses), not the
  template version's, so the page can never promise more time than the attempt will get.
- **Totals.** With a template, `markingScheme.totalMarks` is the sum of `question_count ×
marks_per_question` over the sections (rounded to 2 decimals) and `totalQuestions` the sum of
  the question counts; without one, `totalMarks` is `exams.total_marks`.
- **Passing without a template** is `pass_marks / total_marks` as a percentage (2 decimals), or
  `null` when the exam has no pass marks. With a template it is the template's
  `overall_pass_percentage` (`null` when it has none).
- **Navigation without a template** is `FREE` (the engine default); with one it is the
  template's mode.
- **Requirement merging** also clamps: `warnLatencyMs` is never above `maxLatencyMs`, and
  `speedTestBytes` is never above 131072. A stored value that breaks the setting's schema is
  ignored (the defaults apply and a warning is logged), so a bad saved value cannot break the
  page.
- **The setting is not in the Settings screen catalog**: it is a JSON object saved through the
  system settings API (`KNOWN_SETTINGS` validates it strictly), as the contract describes.
- **Rate limits.** The system check's 30 per exam per hour is counted from the stored runs of the
  student (a repeat of a stored run is idempotent and not counted; runs older than an hour stop
  counting); it answers 429 `RATE_LIMITED` with `Retry-After`. The connectivity endpoints use one
  limiter instance, so the tiny endpoint and the payload share the 60 per minute per address.
- **Where the connectivity endpoints live.** There was no `/system/health` area under `/api/v1`
  (the operational `/health/*` probes are outside it), so a small module `connectivity` serves
  `/api/v1/system/health/connectivity` and `/payload`. Responses are sent with
  `Cache-Control: no-store, no-transform` and `Content-Encoding: identity`.
- **Tests** read binary bodies through a new `rawBody` on the test helper's `InjectResponse`.
