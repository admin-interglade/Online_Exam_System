# Incident response

## Lifecycle
`TRIGGERED` → `ACKNOWLEDGED` → `INVESTIGATING` → `MITIGATED` → `RESOLVED`. Moves go forward (a step
may be skipped); a `RESOLVED` incident can be reopened to `INVESTIGATING` with a note.

| State | Meaning | Who/what moves it |
| --- | --- | --- |
| TRIGGERED | An alert fired (P0/P1 alerts create the incident automatically) | Alertmanager → OES webhook |
| ACKNOWLEDGED | A person owns it | On-call (portal or PagerDuty) |
| INVESTIGATING | Cause being established | Incident owner |
| MITIGATED | Impact stopped, root cause may remain | Incident owner |
| RESOLVED | Recovered and verified, notes written | Incident owner |

## First 10 minutes
1. Acknowledge. Set yourself as owner (portal: Incident → Owner).
2. Open the alert's links: dashboard, logs, traces, error issue, runbook.
3. Decide the severity (P0 outage / P1 degradation / P2 workaround exists / P3 informational).
4. Post in the incident channel: what is broken, who is on it, next update time.
5. Follow the runbook for the symptom (`docs/runbooks/`). Mitigate before diagnosing deeply.

## Records
Each incident holds: number (`INC-YYYY-NNNN`), severity, start and detection time, acknowledgement and
resolution time, affected service and functionality, owner, current status, related alerts, Jira key,
runbook, **root cause**, **resolution notes** and **follow-up actions**. Notes and every status change
are a timeline. Links (traces, logs) are references, never copies of student data.

## Communication
- Internal: incident channel, updates every 15 minutes during an exam, otherwise every 30–60.
- Exam owner/school liaison: plain language, impact and next step.
- Students: only through approved text (the exam owner signs it off).

## Maintenance
Plan windows in the portal (Operations → Maintenance): scope, start, end. The on-call team is told
before it starts (the `MaintenanceStartingSoon` notice), expected alerts of the scope are suppressed
while it runs and normal alerting returns automatically. **Security alerts and critical availability
alerts are never suppressed.**

## After
Blameless review within 3 working days: timeline, root cause, what worked, what did not, follow-ups
with owners and Jira keys. Update the runbook, the thresholds and the alert catalog.

## Rules that never bend
- Never edit attempt, answer, payment or result data by hand to resolve an incident.
- Never paste student data, tokens or payment details into the incident channel or notes.
- Never mark a payment as paid manually.
