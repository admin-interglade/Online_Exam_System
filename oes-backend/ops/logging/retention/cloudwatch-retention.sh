#!/usr/bin/env bash
# CloudWatch Logs retention for the OES logs (docs/log-retention.md). Review, then run once per
# environment with credentials that may change log groups. It changes retention only; it deletes
# nothing by itself (CloudWatch deletes after the period). Set ENVIRONMENT=staging|production.
# NOTE: the log group names below are placeholders for your infrastructure naming; adjust them first.
set -euo pipefail
ENVIRONMENT="${ENVIRONMENT:?set ENVIRONMENT}"
REGION="${AWS_REGION:-ap-south-1}"

set_retention() { # <log group> <days>
  aws logs put-retention-policy --region "$REGION" --log-group-name "$1" --retention-in-days "$2"
  echo "retention $2 days -> $1"
}

# Application logs: 120 days (30 days of fast search is a CloudWatch Insights habit, not a setting)
set_retention "/oes/${ENVIRONMENT}/api"      120
set_retention "/oes/${ENVIRONMENT}/worker"   120
# Security and authentication logs: 12 months (CloudWatch accepts 365)
set_retention "/oes/${ENVIRONMENT}/security" 365
# Error and access detail of the load balancer
set_retention "/oes/${ENVIRONMENT}/alb"      90

# Archive: a subscription filter to Kinesis Firehose -> S3 (Glacier after 30 days) is created by the
# infrastructure code; audit records are NOT archived here (see audit_events and its immutable bucket).
echo "done"
