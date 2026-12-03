# 0003. Permission matrix + role data scope; 403 for out-of-scope ids

- Status: Accepted (2026-12-02)
- Context tickets: OES-1 (RBAC story)

## Context

The RBAC story requires: a documented role/permission matrix, server-side enforcement on every
API, School Admins confined to their school, Students to their own data, and "unauthorized access
returns 403 and is logged". The earlier foundation rule answered every cross-tenant access with
404 to hide existence.

## Decision

1. **One matrix** (`src/modules/auth/permission-matrix.ts`), seeded into `role_permissions` by
   migration and checked against the database by tests. Documented in `docs/rbac.md`.
2. **Permission = action, role = data scope.** ORGANIZATION_ADMIN and PORTAL_ADMIN act on their
   organization, SCHOOL_ADMIN on their school, STUDENT on themselves. Visitor is not a role: it is
   a request without a session and reaches only routes marked `// PUBLIC:`.
3. **Centralized guards:** `requireAccess` (permission) and `requireScope` (client-supplied
   `schoolId` / `studentId`) run before the controller. Services still scope every query.
4. **403 vs 404:**
   - A client-supplied school or student id outside the caller's scope → **403**, and an unknown
     id gets the same 403, so existence cannot be probed.
   - A resource loaded by its own id that the caller cannot see (another tenant's setting,
     enquiry, exam) → **404**, as before.
5. **Every 403 is audited** as `auth.access.denied` by the error handler (user, roles, route
   template, method, reason), so no module can forget to log a denial.

## Consequences

- Changing a grant needs a migration plus the matrix edit; a test fails until both agree.
- The frontend receives the new permission codes in `/auth/me` (additive).
- PORTAL_ADMIN remains organization-scoped (open question #5 in decisions-and-open-questions.md).
