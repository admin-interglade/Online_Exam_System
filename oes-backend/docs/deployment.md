# Environments and deployment

Decision record: [ADR 0004](adr/0004-aws-hosting-and-delivery.md).

| Environment | `APP_ENV`     | How it is deployed                                    | Rules enforced at startup                  |
| ----------- | ------------- | ----------------------------------------------------- | ------------------------------------------ |
| Local       | `local`       | `npm run dev`                                         | Relaxed (mock CAPTCHA, `/__dev/outbox`)    |
| Test / CI   | `test`        | Vitest, real PostgreSQL service                       | Relaxed                                    |
| Development | `development` | Manual run of **Backend Deploy**                      | Relaxed, but HTTPS and TLS to the database |
| Staging     | `staging`     | Automatic after a green CI run on `main`              | Production-grade (see below)               |
| Production  | `production`  | Manual run, approved via GitHub Environment reviewers | Production-grade                           |

"Production-grade" (`src/config/env.schema.ts`): database TLS `verify-full`, HTTPS required,
explicit proxy trust, https-only CORS origins, JSON logs, a generated cookie secret,
`AUDIT_SINK=database`, and a real CAPTCHA provider. The process refuses to start otherwise.

## Configuration sources

- Non-secret values: `deploy/environments/<env>.env` (reviewed in pull requests; validated by
  `tests/unit/deploy-environments.test.ts`).
- Secrets: AWS Secrets Manager → ECS task definition (`DATABASE_URL`, `COOKIE_SECRET`,
  `CAPTCHA_SECRET_KEY`, later provider keys). Never in the repository or GitHub.
- Runtime business settings (fees, OTP policy…): `system_settings` through the API, no deploy.

## Probes for processes without the API port

`WORKER_HEALTH_PORT` (0 = off) starts a small server that answers only `GET /health/live` and `GET /health/ready`
(same body and 200/503 as the API's readiness, from the same dependency registry). Use it as the container's
health check when a deployment runs workers without exposing the API port, for example `WORKER_HEALTH_PORT=9090`
and an ECS/Kubernetes probe on `/health/ready`. Keep it on a private network: it needs no authentication but
reveals dependency status.

## Pipeline

1. **Backend CI** (`.github/workflows/backend-ci.yml`) on every PR and on `main`.
2. **Backend Deploy** (`.github/workflows/backend-deploy.yml`): image → ECR, env file → S3,
   new task definition, **migrations as a one-off ECS task** (deploy stops if they fail), service
   rollout, `/health/ready` smoke test.

GitHub Environment variables needed per environment are listed at the top of the workflow.

## Bootstrapping a new environment

```bash
# 1. Migrations run automatically on the first deploy (or: npm run db:migrate:prod).
# 2. Create the organization, then put its id in AUTH_REGISTRATION_ORGANIZATION_ID:
npm run org:create -- --code OES --name "Central Examination Board"
# 3. Create the first Organization Admin:
npm run auth:create-user -- --role ORGANIZATION_ADMIN --email … --mobile … --name …
# 4. Sign in and set the registration fee through /api/v1/system-settings.
```

## Rolling back

Redeploy the previous image tag by re-running the workflow for that commit. Migrations are
forward-only in deployed environments: write them expand-then-contract so the previous release
keeps working against the new schema.
