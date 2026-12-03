# OES Backend

Backend foundation of the Online Examination System (OES): one platform for a central
organization, its schools and every user role. This project contains **only the foundation**:
configuration, database connectivity and migrations, API/security/error/logging/audit standards,
integration ports with mock adapters, health checks, tests and deployment setup. It has **no
business modules** yet. Feature teams add them under `src/modules/`.

## Contents

1. [Stack](#stack)
2. [Getting started](#getting-started)
3. [Scripts](#scripts)
4. [Project structure](#project-structure)
5. [Conventions at a glance](#conventions-at-a-glance)
6. [Documentation](#documentation)

## Stack

Node.js 22 · TypeScript 6 (strict, ESM) · Express 5 · PostgreSQL 17 · Kysely · zod 4 · pino ·
OpenAPI 3.1 · Vitest. Reasons, assumptions and **open questions for approval**:
[docs/decisions-and-open-questions.md](docs/decisions-and-open-questions.md).

## Getting started

Requirements: Node.js ≥ 22.12, npm ≥ 10, PostgreSQL 15+ (or Docker).

```bash
npm ci
cp .env.example .env              # then set DATABASE_URL and COOKIE_SECRET
docker compose up -d              # optional: local PostgreSQL (oes_dev + oes_test)
npm run db:migrate
npm run dev                       # http://localhost:8080
```

With the bundled compose file, `DATABASE_URL=postgres://oes:oes_local_only@localhost:5432/oes_dev`.
Generate a cookie secret with
`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

Check it is up:

```bash
curl localhost:8080/health/live    # {"status":"ok"}
curl localhost:8080/health/ready   # {"status":"ok","checks":[{"name":"database",...}]}
open http://localhost:8080/docs    # OpenAPI UI (disabled in production by default)
```

The process **refuses to start** with invalid configuration (it lists the offending variable
names, never their values) and exits non-zero if the database stays unreachable after
`DATABASE_STARTUP_RETRIES`. All variables are documented in [.env.example](.env.example).

The frontend's default `VITE_API_BASE_URL=http://localhost:8080/api` works out of the box. Keep
`CORS_ALLOWED_ORIGINS=http://localhost:5173`.

## Scripts

| Script                                                                           | Purpose                                                          |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `npm run dev`                                                                    | Watch mode with `.env`                                           |
| `npm run build` / `npm start`                                                    | Compile to `dist/` / run compiled server                         |
| `npm run verify`                                                                 | **CI gate locally:** typecheck, lint, format check, tests, build |
| `npm run typecheck` · `lint` · `lint:fix` · `format` · `format:check`            | Quality tools                                                    |
| `npm test` · `test:watch` · `test:coverage`                                      | Vitest. Set `TEST_DATABASE_URL` to include real-DB tests         |
| `npm run db:migrate` · `db:migrate:status` · `db:migrate:up` · `db:migrate:down` | Migrations (dev, via tsx)                                        |
| `npm run db:migration:create -- <summary>`                                       | New migration file                                               |
| `npm run db:migrate:prod`                                                        | Migrations from `dist/` (release step)                           |
| `npm run db:seed`                                                                | Environment-aware, idempotent seeds                              |
| `npm run module:new -- <name>`                                                   | Scaffold a feature module                                        |
| `npm run openapi:export`                                                         | Write `dist/openapi.json`                                        |
| `npm run org:create -- --code <CODE> --name <name>`                              | Create an organization (bootstrap a new environment)             |
| `npm run auth:create-user -- --role … --email …`                                 | Create an admin account                                          |
| `npm run rbac:matrix`                                                            | Print the permission matrix (Markdown) for docs/rbac.md          |
| `npm run audit:deps`                                                             | `npm audit` for production deps (high+)                          |

## Project structure

```
src/
  server.ts            process entry: config → logger → DB → deps → listen → graceful shutdown
  app.ts               buildApp(deps): Express app, middleware, routes, server (used by tests too)
  config/              env schema (zod), typed AppConfig, feature-flag & tenant-settings interfaces
  database/            pool + TLS + timeouts, migrator, migrations/, seeds/, transaction helper, CLIs
  modules/             feature-module boundary (empty) + AppModule contract + README
  middleware/          request context, security (HTTPS/headers/CORS/CSRF/rate limit), auth guards, errors
  common/              errors, envelopes, pagination, validation, roles, security primitives, utils
  integrations/        provider ports (email, sms, storage, payments, identity), mocks, HTTP client, webhooks
  observability/       logger, request context, audit, health registry, metrics contract
  routes/              /health/*, /api/v1 registration, OpenAPI
  types/               Express Request type augmentation
tests/                 unit/, integration/ (loopback inject + real PostgreSQL), helpers/
templates/module/      module scaffold used by `npm run module:new`
docs/                  architecture and standards
```

## Conventions at a glance

- **Endpoints:** `/api/v1/<kebab-plural>`. Success `{ data, meta? }`. Errors
  `{ error: { code, message, correlationId, details? } }`. Pagination `?page&pageSize` (≤ 100), `?sort=-createdAt`.
- **Layers:** controller (HTTP) → service (rules, transactions, audit) → repository (tenant-scoped SQL).
- **Security:** deny by default (`requireAuth`/`requireAccess` + the permission matrix),
  `requireScope` for client-supplied school/student ids (403, audited), tenant checks in services
  (cross-tenant by id → 404), zod on every input and output, no secrets in code or logs.
  See [docs/rbac.md](docs/rbac.md).
- **Errors:** throw `AppError` for expected failures. Anything else becomes a generic 500 and is logged in full.
- **Logs:** pino JSON with `correlationId`. Audit via `app.deps.audit.record(...)`.
- **Config:** only `src/config` reads `process.env`. Only `integrations/http` makes outbound calls.

## Documentation

| Doc                                                                     | Covers                                                                                               |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [architecture.md](docs/architecture.md)                                 | Layers, dependency rules, naming, request lifecycle                                                  |
| [api-conventions.md](docs/api-conventions.md)                           | Versioning, status codes, envelopes, validation, pagination, headers, OpenAPI                        |
| [database-conventions.md](docs/database-conventions.md)                 | Connectivity, naming, keys, timestamps, tenant scoping, transactions, migrations, backups, retention |
| [security.md](docs/security.md)                                         | TLS, headers, CORS/CSRF, sessions, authorization, passwords, uploads, secrets (OWASP-mapped)         |
| [observability.md](docs/observability.md)                               | Logs, audit schema & integrity, health, metrics, alerting                                            |
| [integrations.md](docs/integrations.md)                                 | Provider ports, HTTP client, webhooks, idempotency                                                   |
| [development-workflow.md](docs/development-workflow.md)                 | Branching, PR checklist, CI gates, dependency hygiene, deployment                                    |
| [decisions-and-open-questions.md](docs/decisions-and-open-questions.md) | Stack rationale, assumptions, items needing approval                                                 |
| [src/modules/README.md](src/modules/README.md)                          | How to build a feature module                                                                        |
| [rbac.md](docs/rbac.md)                                                 | Roles, permission matrix, data scope, audited denials                                                |
| [data-model.md](docs/data-model.md)                                     | Every table and relationship (ER diagram)                                                            |
| [public-site-api.md](docs/public-site-api.md)                           | Public website endpoints (fee, calendar, eligibility, enquiries) and frontend wiring                 |
| [admin-dashboard-api.md](docs/admin-dashboard-api.md)                   | Portal Admin dashboard aggregates: endpoints, counting rules, periods, what is not built yet         |
| [school-management-api.md](docs/school-management-api.md)               | School onboarding and management: endpoints, rules, invitations, deactivation, audit events          |
| [school-admin-management-api.md](docs/school-admin-management-api.md)   | School Admin accounts: list, edit, deactivate, reset, history                                        |
| [student-management-api.md](docs/student-management-api.md)             | Student search, details, corrections, merge, change requests                                         |
| [configuration-api.md](docs/configuration-api.md)                       | System Settings: managed settings, validation, history, maintenance banner                           |
| [deployment.md](docs/deployment.md)                                     | Environments, configuration sources, CD pipeline, bootstrapping                                      |
| [adr/](docs/adr/README.md)                                              | Architecture decision records                                                                        |
