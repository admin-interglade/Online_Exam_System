# On-call setup

OES alerts are paged through the organization's approved on-call platform (**PagerDuty**). This
document describes the process; **names, phone numbers, schedules and escalation timings live in
PagerDuty**, never in this repository or in the application.

## Roles
| Role | Responsibility |
| --- | --- |
| Primary on-call | Acknowledges P0/P1, drives the first response, opens the incident |
| Secondary on-call | Takes over when the primary does not acknowledge, or pairs on a P0 |
| Engineering lead | Escalation point for unresolved P0, data-risk and exam-extension decisions |
| Exam owner | Decides exam extension, student communication and school liaison |

## Routing (Alertmanager → PagerDuty)
| Severity | Notification | Acknowledge within | Escalation (configured in PagerDuty) |
| --- | --- | --- | --- |
| P0 | PagerDuty (high urgency) + Slack | 5 minutes | primary → secondary → engineering lead |
| P1 | PagerDuty + Slack | 15 minutes | team on-call → secondary |
| P2 | Slack + team mailbox | next business hours | none |
| P3 | Slack notice | none | none |

The acknowledgement and escalation timers are PagerDuty escalation-policy settings. They are
configurable there; the values above are the recommended defaults. OES records what it is told
(escalation level on the alert) and shows it in the Alert details screen.

## Heightened cover during exam windows
Staff the on-call rota for scheduled exams (see
[exam-window checklist](exam-window-checklist.md)): a named primary and secondary for the exam
window plus the grace period, a person watching the Exam operations dashboard, and a reachable
engineering lead. Exam-related alerts rise one severity during the window.

## Keys and secrets
PagerDuty routing keys, Slack webhooks and the SMTP password are mounted from the secret store as
files (see `ops/alerting/alertmanager.yml`). Rotate them when a person leaves the rota.

## Handover
At each shift change: open incidents, alerts under watch, planned maintenance and any exam within
24 hours (portal: Operations → Alerts / Incidents / Maintenance).

## Access
Production dashboards, logs, traces and error tracking are restricted by RBAC to the on-call and
operations roles. The admin portal operations screens need `operations:read` (view) and
`operations:manage` (acknowledge, incidents, maintenance, thresholds).
