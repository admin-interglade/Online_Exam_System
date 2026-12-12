# Exam start: instructions, system check, declaration and eligibility (student)

**Backend contracts:** `oes-backend/docs/exam-eligibility-api.md` and
`oes-backend/docs/exam-instructions-api.md` (the source of truth for paths, fields, codes and
messages; this file only records how the frontend uses them). Feature: `features/student-exam-start/`,
service `services/student-exam-start/`, hook `hooks/use-exam-start.ts`.

## Pages

| Path                                             | What                                                                                   |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `/app/student/exams/:examId`                     | Instructions and system check, declaration, eligibility checks, Start Exam             |
| `/app/student/exams/:examId/attempts/:attemptId` | "Exam started": the server's attempt times and a note that there is no exam screen yet |

`:examId` is the exam (event) id. Both need the STUDENT role with `exams:read`; recording the
declaration and starting need `attempts:take`. Guards are for usability: the server checks
everything again. Entry links: "Exam page" on the student exam schedule (list and event page) when
the student has a registration that is not cancelled.

## Wired calls

| Call                                             | Used for                                                                                                                                                                   |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /student/exams/:id/instructions`            | The whole page: instructions, requirements, declaration **and** the embedded eligibility (the single query `useExamInstructions`; refetching it refreshes the eligibility) |
| `POST /student/exams/:id/consent`                | `{ consentAccepted: true, consentVersion }` (the declaration version shown)                                                                                                |
| `POST /student/exams/:id/system-check`           | Best-effort report of a finished run                                                                                                                                       |
| `POST /student/exams/:id/start`                  | `{ consentConfirmed: true }`, only on a click                                                                                                                              |
| `GET /system/health/connectivity` (+ `/payload`) | Latency (median of 3) and the optional speed test                                                                                                                          |

`GET /student/exams/:id/eligibility` is implemented in the service but not used by the page, because
the instructions embed the same result.

## Behaviour worth knowing

- **The server decides.** The eligibility, every message and the start are the server's. The page
  never invents a failure message (it shows each check's own `message`, and the `details` of a 403
  `EXAM_NOT_ELIGIBLE`). `eligible` is shown as true only when the flag is true **and** no check in
  the same response failed. Every key of `checks` is rendered (an unknown key is shown generically).
  The instructions are never cached and are re-read on window focus, after the declaration and after
  every start (success or refusal).
- **Start is enabled only when** the mode is ONLINE, `eligibility.eligible` is true, every mandatory
  system check is PASSED or WARNING (a required camera, microphone or fullscreen must be PASSED), the
  declaration is recorded (the consent check passes) and the student has `attempts:take`. No timer
  runs in the browser before the server answers; after a 201/200 the attempt page opens with the
  server times (`offsetMs` is learned from the attempt's `startedAt`). A running attempt shows
  **Resume exam** (the same start call returns it with `resumed: true`).
- **In-person exams** (`mode: IN_PERSON`, or any mode other than ONLINE): instructions and checks are
  shown, no system check runs and no Start button is offered.
- **Declaration.** The text and version come from the response. Ticking the box only enables
  "Accept and record declaration"; it is recorded when the server confirms and the page is re-read.
  A 409 on `consentVersion` means the text changed: the new text is loaded and the student reads it
  again.
- **System check** (`system-check/`, pure helpers plus an injectable environment so they are unit
  tested). Everything it compares against comes from `technicalRequirements`; nothing is hard-coded.
  - BROWSER (name/version from `userAgentData` brands, else the user agent; not used for security),
    INTERNET (median of 3 round trips; above `warnLatencyMs` WARNING, above `maxLatencyMs` or offline
    FAILED; a speed test only when `internet.speedTest` is true, approximate Mbps against
    `minDownloadMbps`, below it only a WARNING), SCREEN_RESOLUTION (screen FAILED, window WARNING;
    compared whichever way it is turned) are always mandatory.
  - WEBCAM / MICROPHONE / FULLSCREEN follow REQUIRED / OPTIONAL / NOT_REQUIRED (optional failures are
    WARNING; not required shows "Not required" and touches no device). Every stream opened for a test
    is stopped at once. Fullscreen can only be tried from a click ("Enter fullscreen"): a required
    fullscreen is FAILED ("not tested yet") until the `fullscreenchange` event confirms it, and the
    page leaves fullscreen again.
  - Statuses CHECKING / PASSED / WARNING / FAILED / NOT_REQUIRED are shown as icon **and** text in a
    Check / Status / Action table, with per-check retry and "Run checks again".
  - Each run has a `checkSessionId` (`CHECK-` + 12 hex characters); a run replaced while it is going is
    ignored. After a run completes (and after a fullscreen confirmation) the finished results are
    reported, never `CHECKING`, with small `details`. A failure to report only shows a note.
- The connectivity requests use `skipAuthHandling` and send no custom headers (a custom header would
  need a CORS preflight the server does not allow).

## Not built

An exam runner (the attempt page shows no questions), an admin view of the reported checks, and any
proctoring.
