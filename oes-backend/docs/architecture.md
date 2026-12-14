# Architecture

## Layers and dependency rules

```
                 ┌──────────────────────────── src/server.ts (composition root) ───────────────────────────┐
                 │ loads config → logger → database → integrations → audit → buildApp(deps) → listen        │
                 └──────────────────────────────────────────────────────────────────────────────────────────┘
HTTP request ─► middleware (request context → HTTPS → headers → CORS → CSRF → rate limit)
            ─► routes/  (/health/*, /api/v1/<module>)
            ─► modules/<m>/<m>.controller.ts   HTTP only: schemas, guards, DTO in/out
            ─► modules/<m>/<m>.service.ts      business rules, transactions, audit
            ─► modules/<m>/<m>.repository.ts   data access only, tenant-scoped queries
            ─► database/ (Kysely + pg pool)          integrations/ (provider ports)
```

| Folder           | Responsibility                                                        | May import                                                                            |
| ---------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `config/`        | Env schema, typed `AppConfig`, settings/feature-flag interfaces       | `common/`                                                                             |
| `common/`        | Errors, envelopes, pagination, validation, roles, security primitives | nothing app-specific (no `modules/`)                                                  |
| `observability/` | Logger, request context, audit, health, metrics                       | `common/`, `config/`                                                                  |
| `database/`      | Pool, migrations, seeds, transaction helper, `Database` type          | `common/`, `config/`                                                                  |
| `integrations/`  | Provider interfaces, mock adapters, HTTP client, webhooks             | `common/`, `config/`, `observability/`                                                |
| `middleware/`    | Cross-cutting HTTP concerns and guards                                | everything above                                                                      |
| `routes/`        | Registration, versioning, health, OpenAPI                             | everything above + `modules/index.ts`                                                 |
| `modules/<m>/`   | One business capability                                               | foundation folders; **never another module's internals**, only its `index.ts` exports |

Rules:

- **No globals.** Collaborators come from `app.deps` (built in `server.ts`, replaceable in tests).
- **Controllers never touch the database; repositories never contain business rules.**
- **Modules talk to each other through exported services**, not by querying another module's tables.
- **Only `config/` reads `process.env`** (lint-enforced). **Only `integrations/http` performs outbound HTTP.**
- Interfaces live where they are consumed (`SessionResolver`, `EmailProvider`, `AuditSink`...) so
  implementations can be swapped without touching callers.

## Naming conventions

| Thing                | Convention                            | Example                                               |
| -------------------- | ------------------------------------- | ----------------------------------------------------- |
| Files                | kebab-case, role suffix               | `exam-sessions.service.ts`                            |
| Module folder/prefix | kebab-case plural noun                | `src/modules/exam-sessions` → `/api/v1/exam-sessions` |
| Classes / types      | PascalCase                            | `ExamSessionsService`, `ExamSessionDto`               |
| Functions/variables  | camelCase                             | `findById`, `toLimitOffset`                           |
| Constants            | UPPER_SNAKE (objects `as const`)      | `ERROR_CODES`, `PAGINATION`                           |
| DB tables/columns    | snake_case, plural tables             | `exam_sessions.created_at`                            |
| JSON fields          | camelCase                             | `createdAt`, `schoolId`                               |
| Permissions          | `<module>:<action>`                   | `exam-sessions:create`                                |
| Audit actions        | `<module>.<entity>.<past-tense-verb>` | `exam-sessions.session.started`                       |
| Error codes          | UPPER_SNAKE in `ERROR_CODES`          | `VALIDATION_FAILED`                                   |
| Feature flags        | kebab-case                            | `proctoring-v2`                                       |
| Env vars             | UPPER_SNAKE, grouped by prefix        | `DATABASE_POOL_MAX`                                   |

## Request lifecycle

1. `correlationMiddleware` accepts a valid `X-Correlation-ID` (the business operation) or mints a
   `cor_` id, gives the request its own `req_` id (`X-Request-Id`), and echoes both on the response;
   `requestLoggerMiddleware` writes the request line; after body parsing, `requestContext` binds the ids
   to an `AsyncLocalStorage` context (`observability/request-context.ts`) that the logger, the audit
   service, outbound HTTP, the queue and database transactions read (docs/structured-logging-api.md).
2. Security middleware: HTTPS enforcement → helmet headers → CORS → origin check for cookie-bearing
   writes → rate limit.
3. JSON body parsing (`BODY_LIMIT_BYTES`), then route schema validation (zod, in
   `common/http/api-router.ts`). Invalid input never reaches a guard or handler.
4. Guards (`requireAuth`, `requireAccess`) resolve the principal via `SessionResolver`.
5. Handler → service → repository. Services enforce tenant scope and ownership.
6. Response validated and stripped against the response schema (no accidental field leaks).
7. Any thrown error becomes the standard error envelope (`middleware/error-handler.ts`).
8. `request completed` log line with status and `responseTime`.
