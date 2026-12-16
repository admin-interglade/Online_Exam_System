# Exam device access (mobile exam policy)

Per-exam setting that decides whether **phones** may take an exam. Part of the responsive-UI work.
No new endpoints: it extends R20 to R22 and the exam start.

## Decisions (confirm with the business)

1. **Per exam, default allowed.** `exams.mobile_exam_allowed boolean not null default true`
   (migration `202612260001_exam_mobile_access`). Every existing exam keeps its behaviour.
2. **Phones only.** Tablets and computers are never restricted. A rotated tablet is still a tablet.
3. **Enforced on the server when the exam is started** (`POST /student/exams/:examId/start`).
   Nothing is created or locked on refusal. It is checked before the eligibility checks.
4. **Best effort by nature.** The class comes from `User-Agent` and `Sec-CH-UA-Mobile`
   (`common/http/device-class.ts`), which the client controls. It stops honest phone use and
   accidents; it is not an anti-cheating control, and a user who spoofs the header gets through.
   iPadOS in "desktop website" mode looks like a Mac and is treated as a computer.
5. **Running attempts are untouched.** Resume, answers and submission do not re-check the device,
   so changing the policy or switching device cannot cut a student off mid-exam.

## API changes

| API                                       | Change                                                                                                                                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R21 `POST /admin/exams`                   | Optional `mobileExamAllowed` (boolean, default `true`).                                                                                                                                  |
| R22 `PUT /admin/exams/:id`                | Optional `mobileExamAllowed`.                                                                                                                       |
| R20 `GET /admin/exams/:id`                | Returns `mobileExamAllowed`.                                                                                                                                                             |
| `GET /student/exams/:examId/instructions` | Returns `mobileExamAllowed`, so the screen can explain before Start.                                                                                                                     |
| `POST /student/exams/:examId/start`       | 403 `MOBILE_EXAM_NOT_ALLOWED` when the exam blocks phones and the request is from one. Message: "This exam cannot be taken on a phone. Please use a tablet, laptop or desktop computer." |

Public exam details (R12) are unchanged; add the field there only if the public site must show it.

## Tests

- `tests/unit/device-class.test.ts`: iPhone, Android phone/tablet, iPad, Windows, Mac, client hint.
- `tests/integration/browser-compat.test.ts`: CORS/security contract per browser engine.
- Not yet written: an integration test of the 403 on start (needs the database-backed test setup).
