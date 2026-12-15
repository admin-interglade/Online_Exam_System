# Retention files for the external log stores

The policy is in [docs/log-retention.md](../../../docs/log-retention.md). These files turn it into
settings of the platform that holds the logs. Pick the one for the platform in use; none is applied
by the repository. Applying them is a platform change: review the periods with the sign-off table in
the policy first.

| File                         | Platform                   | Applies                                                |
| ---------------------------- | -------------------------- | ------------------------------------------------------ |
| `opensearch-ism-policy.json` | OpenSearch / Elasticsearch | hot 30 d, warm to 120 d, then delete                   |
| `loki-retention.yaml`        | Grafana Loki               | 120 d (application), 12 months (security), 7 d (debug) |
| `cloudwatch-retention.sh`    | AWS CloudWatch Logs        | 120 d / 365 d / 90 d log-group retention               |

Audit records are never kept here: `audit_events` is the record.
