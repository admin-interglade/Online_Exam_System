# Feature modules

Business capabilities live here, one folder per module. The foundation registers none.

## Create a module

```bash
npm run module:new -- exam-sessions
```

This generates (from `templates/module/`, verified to compile, lint and run end to end):

```
src/modules/exam-sessions/
  index.ts                         public surface: { name, prefix, routes }
  exam-sessions.controller.ts      HTTP: routes, schemas, guards, DTO mapping
  exam-sessions.service.ts         business rules, transactions, audit
  exam-sessions.repository.ts      data access, tenant-scoped queries
  exam-sessions.schemas.ts         zod request/response DTOs (→ OpenAPI)
  exam-sessions.tables.ts          Kysely table types (Database augmentation)
  exam-sessions.permissions.ts     `<module>:<action>` permission codes
src/database/migrations/<stamp>_create_exam_sessions.ts
```

Then register it in `src/modules/index.ts`, migrate, and write tests in
`tests/integration/<module>.test.ts` (happy path, validation, 401, 403, cross-tenant 404).
New permission codes go into `src/modules/auth/permission-matrix.ts` plus a migration
(see docs/rbac.md).

## Rules

- Controller → service → repository, one direction only. Controllers never query; repositories never decide.
- Other modules may import only what a module exports from its `index.ts` (usually a service).
  Never import another module's repository or tables.
- Every route has guards (or a comment explaining why it is public) and request + response schemas.
- Every query is tenant-scoped. Cross-tenant reads by id return 404; client-supplied `schoolId` /
  `studentId` are checked with `requireScope` from `modules/auth` (403, audited).
- Audit security-relevant and business-significant actions (`<module>.<entity>.<verb>`).
- Module-specific config goes into `env.schema.ts` under a `<MODULE>_` prefix.
