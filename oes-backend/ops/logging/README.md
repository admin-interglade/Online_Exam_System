# Centralized logging: shipping, search, dashboards, alerts, retention

> The retention policy and the platform retention settings are in [docs/log-retention.md](../../docs/log-retention.md) and [retention/](retention/).

The application writes **one JSON line per event to stdout** (12-factor). It never talks to a log
platform itself, so a slow or failing platform can never delay an exam request, an answer save or a
submission (writes are asynchronous and a failing sink is dropped, see `docs/structured-logging-api.md`).
A shipper next to the process reads stdout and forwards the lines. These files are the **ready-to-apply
configuration**; nothing here is applied by the application, and no vendor SDK is bundled.

| File                                | Purpose                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `fluent-bit.conf`                   | Shipper: stdout JSON to OpenSearch / Loki / CloudWatch (pick one output)   |
| `parsers.conf`                      | Fluent Bit JSON parser (ISO `timestamp`)                                   |
| `opensearch-index-template.json`    | Field mapping for ELK / OpenSearch (keyword ids, text message)             |
| `dashboards/oes-operations.ndjson`  | OpenSearch Dashboards saved searches + visualizations                      |
| `dashboards/oes-operations.grafana.json` | The same panels for Grafana (Loki data source)                       |
| `alerts/loki-alerts.yaml`           | Loki ruler alert rules                                                     |
| `alerts/cloudwatch-metric-filters.json` | CloudWatch metric filters + alarms for the same conditions             |

## The line

```json
{"timestamp":"2026-10-30T10:15:32.421Z","level":"INFO","service":"oes-backend","environment":"production",
 "version":"0.1.0","message":"API request completed","correlationId":"cor_01JXYZ123","requestId":"req_01JXYZ456",
 "userId":"usr_12345","role":"STUDENT","attemptId":"att_789","operation":"exam.answer.save","method":"PUT",
 "route":"/api/v1/student/exam-attempts/:attemptId/answers/:questionId","statusCode":200,"durationMs":84}
```

Fields: `timestamp level service environment version message correlationId` always; `requestId userId
role attemptId examId questionId queueName messageId jobId retryCount errorCode errorType provider
operation method route statusCode durationMs` when known. Browser lines carry `service: oes-frontend`
and `source: browser`; workers carry their own `service` (for example `exam.evaluation-worker`).

## Searching one business operation

Search the platform for the **correlation id** (the browser shows it in error messages as
"Reference: cor_..."). One search returns the browser lines, every API request of the operation, the
service events, the queue messages and the worker lines:

- OpenSearch / Kibana: `correlationId:"cor_01JXYZ123"`
- Loki: `{app="oes-backend"} | json | correlationId="cor_01JXYZ123"`
- CloudWatch Logs Insights: `fields @timestamp, service, message, operation | filter correlationId = "cor_01JXYZ123" | sort @timestamp`

Other common searches: `requestId`, `userId`, `attemptId`, `operation:"exam.submit"`,
`level:"ERROR"`, `errorCode:"EVALUATION_ERROR"`, `statusCode:>=500`.

## Choosing the platform

Set `LOG_OUTPUT` in the shipper's environment to `opensearch`, `loki` or `cloudwatch`
(`fluent-bit.conf` has one `[OUTPUT]` per option; keep the one the organization approved and delete the
others). Run the shipper as a sidecar or a node agent with read access to the container stdout.

## Retention (proposed, confirm with the business)

| Environment | Hot (searchable) | Archive |
| ----------- | ---------------- | ------- |
| Development | 3 days           | none    |
| QA / UAT    | 14 days          | none    |
| Production  | 30 days          | 90 days |

Audit records are NOT application logs: they live in the append-only `audit_events` table (7 years
for exam and result events, see `docs/observability.md`). Deleting application logs never affects the
audit trail, and the audit trail never depends on the log platform.

## Access control (RBAC)

Application logs contain user and attempt identifiers. Restrict them:

- Production indices / log groups: read access only for the on-call engineering and support roles,
  through the platform's own RBAC (OpenSearch security roles, Grafana teams, IAM policies).
- Developers get development and QA by default, production on request, time-limited.
- Student-related searches (a `userId` or `attemptId`) belong to support and engineering only.
- Nobody gets write or delete access to the production indices except the platform team.
- The application exposes no endpoint that reads logs. Its only runtime control is
  `GET|PUT /api/v1/admin/system/log-level` (permission `logging:manage`, Portal Admin, audited,
  temporary, at most 60 minutes).

## Troubleshooting

| Symptom                                   | Check                                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| No lines in the platform                  | `LOG_PRETTY` must be false; run `kubectl logs` / `docker logs` to see raw JSON     |
| Lines without `correlationId`             | Startup/shutdown lines use one process id (`cor_...`); request lines always have it |
| A user cannot give a reference            | The id is in the response header `X-Correlation-ID` and in `error.correlationId`   |
| Need more detail for one incident         | `PUT /api/v1/admin/system/log-level {"level":"debug","expiresInMinutes":15}`       |
| Suspected secret in a log                 | Report it; the sanitizer key list is `src/observability/log-sanitizer.ts`          |
