# One active exam session per student

Extends [exam-recovery-api.md](exam-recovery-api.md) (exam sessions, resume) and
[exam-submission-api.md](exam-submission-api.md) (proctoring events). Backend and frontend share
this contract. Envelopes, session cookie and error shape as everywhere (`{ error: { code, message,
details } }`).

## Decisions (confirm with the business)

1. **Policy `concurrentSessionPolicy`**: `BLOCK_NEW` (default) or `TERMINATE_PREVIOUS`. Resolved
   when the attempt starts: organization setting `exams.concurrent-session-policy` (a JSON string
   saved through the settings API; not in the Settings screen catalog) else the default, and
   **captured on the attempt** (`exam_attempts.concurrent_session_policy`), so changing the setting
   never affects a running exam. There is no per-template column (the organization setting is
   enough; add one later if exams of one organization need different policies).
2. **What is a second session.** A second *sign-in* (another browser or device), not a second tab:
   tabs of one sign-in keep following the resume policy (`allowNewTabResume`, max resumes).
   - **At sign-in** (students only, after the password and the contact verification passed): if
     the student has an `IN_PROGRESS`, unexpired attempt and **another live sign-in** exists (not
     revoked, not expired, seen within the last 3 minutes; the sign-in this browser already holds
     is excluded, because signing in again from the same browser only rotates it):
     - `BLOCK_NEW` → **409 `ACTIVE_EXAM_SESSION`** ("You have an exam in progress on another
       device…"), no session is created, a failed login event `ACTIVE_EXAM_SESSION` is stored.
     - `TERMINATE_PREVIOUS` → the other sign-ins are revoked (`revoked_reason`
       `EXAM_SESSION_REPLACED`; their next request is 401), the attempt's active exam window is
       ended (`REPLACED`) and the new sign-in succeeds. The audit event `auth.session.created`
       carries `examSessionsReplaced`.
   - **At `POST /student/exam-attempts/:id/resume`**: when the active exam session was opened under
     a *different sign-in* and is fresh (heartbeat < 60 s), the policy decides: `BLOCK_NEW` → 409
     `ACTIVE_EXAM_SESSION` (the first window keeps the exam); `TERMINATE_PREVIOUS` → the newcomer
     takes the exam over (the old exam session becomes `REPLACED`, the student's other sign-ins
     are revoked, a resume is counted and the resume limit still applies). This covers a student
     who signed in on two devices before the exam started.
3. **Proctoring incident.** Every blocked or terminated attempt is a proctoring event of the attempt:
   `CONCURRENT_SESSION_BLOCKED` (severity `WARNING`) or `CONCURRENT_SESSION_TERMINATED`
   (`CRITICAL`, flagged for review) with `ip`, `user_agent` and `device_fingerprint` of the **new**
   device and `details` `{ policy, source: 'SIGN_IN' | 'EXAM_RESUME', otherSessions, sameFingerprint
   }`. They are **not** counted as violations of the proctoring policy (the legitimate student must
   never be force-submitted because someone else tried to sign in).
4. **Fingerprint.** The browser sends `X-Device-Fingerprint`: SHA-256 hex (64 chars) of non-sensitive
   attributes (user agent, language, screen size, time zone, hardware concurrency); never raw
   values. Sent on login and on the exam runner calls. A missing or malformed header is ignored
   (advisory signal, never a 400). Stored lower-cased on `auth_sessions`, `exam_attempts` (the
   device that started the attempt, with `ip` and `user_agent`), `exam_attempt_sessions` (with the
   sign-in `auth_session_id`) and `proctoring_events`. The fingerprint is evidence only: it never
   authorizes or blocks anything by itself. CORS allows the header.

## Schema (migration `202612190001_exam_single_session`)

`exam_attempts` +`concurrent_session_policy`, +`device_fingerprint`; `exam_attempt_sessions`
+`device_fingerprint`, +`auth_session_id`; `auth_sessions` +`device_fingerprint` and the revoke
reason `EXAM_SESSION_REPLACED`; `login_events` failure reason `ACTIVE_EXAM_SESSION`;
`proctoring_events` +`ip`, +`user_agent`, +`device_fingerprint` and the event types
`CONCURRENT_SESSION_BLOCKED`, `CONCURRENT_SESSION_TERMINATED`.

## Frontend behaviour

- Computes the fingerprint once per page load and sends `X-Device-Fingerprint` on sign-in, exam start and every exam-runner call (other calls do not carry it).
- Login: `ACTIVE_EXAM_SESSION` shows the server message on the sign-in form.
- Exam runner: `ACTIVE_EXAM_SESSION` or `SESSION_REPLACED` shows a blocking screen (the exam is
  open on another device/window); a 401 during an exam shows that the sign-in ended (it may have
  been replaced) with a sign-in link.

## Not built

A per-template policy column, an admin screen for the incidents (they are ordinary proctoring
events), counting the incidents toward forced submission, comparing fingerprints to block (they
are evidence only).

## Changes during implementation

- Another sign-in counts as live when `last_seen_at` is within 3 minutes (the session is touched
  at most once a minute while the student is active), so a crashed device does not lock the
  student out of their own exam for hours.
- The resume check only treats a different *sign-in* as a second device; a different fingerprint
  with the same sign-in is stored but never blocks (browser updates change fingerprints).
- The blocked-resume incident is written after the refused transaction rolled back (the same
  place the resume refusals are audited), so it is stored even though the request fails.
