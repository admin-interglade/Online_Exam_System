# 0004. Host on AWS ap-south-1; deliver through GitHub Actions

- Status: Accepted (2026-12-02)
- Context ticket: OES-1 (environments, CI/CD)

## Decision

- **Region:** ap-south-1 (Mumbai), close to users and for data-residency expectations.
- **Runtime:** the existing Docker image on ECS Fargate behind an Application Load Balancer (TLS
  terminates at the ALB; `TRUST_PROXY=1`).
- **Database:** Amazon RDS for PostgreSQL 17, TLS `verify-full` (enforced by config).
- **Images:** Amazon ECR, tagged with the git SHA.
- **Secrets:** AWS Secrets Manager, injected by the ECS task definition (`DATABASE_URL`,
  `COOKIE_SECRET`, `CAPTCHA_SECRET_KEY`, …). Non-secret settings per environment live in
  `deploy/environments/<env>.env`, published to S3 by the pipeline and loaded as an ECS
  environment file.
- **Environments:** development (APP_ENV=development), staging and production (both
  "deployed": production-grade rules enforced at startup).
- **Pipeline:** `.github/workflows/backend-ci.yml` (typecheck, lint, format, tests against
  PostgreSQL, build, OpenAPI export, dependency audit, Docker build) then
  `.github/workflows/backend-deploy.yml`: build and push image → run migrations as a one-off ECS
  task with the same image → roll out the service and wait for stability → `/health/ready` smoke
  test. A green CI run on `main` deploys to staging; production needs a manual run approved
  through a GitHub Environment with required reviewers. AWS access uses GitHub OIDC (no stored
  keys).

## Consequences

- Infrastructure (VPC, ALB, ECS cluster/service, RDS, buckets, IAM roles) must be provisioned
  once; it is not in this repository yet (Terraform/CDK is a follow-up).
- Migrations must stay backward compatible with the previous release during a rolling deploy
  (expand, then contract).
- Rate limits are per instance until a shared store (Redis/ElastiCache) is added.
