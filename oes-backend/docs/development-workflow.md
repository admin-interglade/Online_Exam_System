# Development workflow

## Branching (trunk-based, short-lived branches)

- `main` is always deployable and protected: PR + passing CI + ≥ 1 approving review (2 for
  `src/common/security`, `src/middleware`, `src/config`, migrations), no direct pushes, linear history (squash merge).
- Branch names: `feat/<ticket>-<slug>`, `fix/<ticket>-<slug>`, `chore/<slug>`, `docs/<slug>`.
- Commits: Conventional Commits (`feat(exam-sessions): add submit endpoint`).
- Releases: tag `vX.Y.Z` from `main`. Staging deploys from `main`; production deploys from tags.

## Pull request checklist

- [ ] `npm run verify` passes locally (typecheck, lint, format, tests, build).
- [ ] New endpoints have request + response schemas, guards, and tests for 401, 403 (missing permission, out-of-scope school/student), and 404 cross-tenant. New permissions go into `permission-matrix.ts` plus a migration (docs/rbac.md).
- [ ] Repository queries are tenant-scoped; services audit sensitive actions.
- [ ] Migrations are forward-safe (expand/contract), indexed, and named by convention.
- [ ] No secrets, personal data or `console.*`; new env vars added to `env.schema.ts` and `.env.example`.
- [ ] Docs updated (API conventions, decisions) when a convention changes.

## Review focus

Correctness and tests first; then security (authz, tenant scope, input bounds, logging of
sensitive data); then layering (controller/service/repository); then naming and style
(automated by ESLint/Prettier, so don't bikeshed).

## CI quality gates (`.github/workflows/backend-ci.yml`)

typecheck → lint (0 warnings) → format check → tests with coverage against a real PostgreSQL →
build → OpenAPI export → `npm audit` (high+) → Docker image build. All must pass to merge.

## Dependency and security hygiene

- Weekly Dependabot/Renovate PRs; patch/minor auto-merge after CI, majors reviewed.
- New runtime dependencies need a reason in the PR (prefer the standard library).
- `npm ci --ignore-scripts`; review any package that needs install scripts.
- Optional: enable GitHub secret scanning, CodeQL, and container image scanning (Trivy) on the image.

## Deployment

1. Build the image (`Dockerfile`: multi-stage, non-root, tini for signals).
2. Run migrations as a one-off job: `node dist/database/cli/migrate.js latest`.
3. Roll out instances. Liveness → `/health/live`, readiness → `/health/ready`.
   Configure the orchestrator's termination grace ≥ `SHUTDOWN_GRACE_MS` + 5 s.
4. Behind the load balancer: set `TRUST_PROXY` to the LB's CIDR. TLS terminates at the LB.
5. Resource baseline (to tune with load tests before exam season): 0.5 vCPU / 512 MiB per
   instance, ≥ 2 instances across zones, horizontal autoscaling on CPU and p95 latency.
