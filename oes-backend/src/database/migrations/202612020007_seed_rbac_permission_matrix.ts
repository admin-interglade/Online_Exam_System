import { type Kysely, sql } from 'kysely';

/**
 * RBAC permission matrix (OES-1 RBAC story). Seeds every permission and role grant from
 * `src/modules/auth/permission-matrix.ts` as of this migration (the dashboard permissions came
 * with 202612020005). Values are copied, not imported, so this migration never changes after it
 * has run. Later grant changes need their own migration; the PostgreSQL test suite fails while
 * the database and the matrix disagree.
 */

const PERMISSIONS = [
  ['organization:read', 'View organization details'],
  ['organization:manage', 'Change organization details'],
  ['schools:read', 'View schools'],
  ['schools:manage', 'Create, change and deactivate schools'],
  ['users:read', 'View user accounts'],
  ['users:manage', 'Create, change and disable admin accounts and roles'],
  ['students:read', 'View student profiles'],
  ['students:manage', 'Change student profiles and status'],
  ['student-categories:read', 'View student categories'],
  ['student-categories:manage', 'Create and change student categories'],
  ['exams:read', 'View exams and exam levels'],
  ['exams:manage', 'Create, schedule and publish exams and exam levels'],
  ['questions:read', 'View question banks'],
  ['questions:manage', 'Create and change questions'],
  ['attempts:take', 'Start and submit exam attempts'],
  ['attempts:read', 'View exam attempts'],
  ['results:read', 'View results and performance'],
  ['results:publish', 'Compute, override and publish results'],
  ['payments:create', 'Pay registration and exam fees'],
  ['payments:read', 'View payments and transactions'],
  ['payments:refund', 'Refund payments'],
  ['study-materials:read', 'View study materials'],
  ['study-materials:manage', 'Upload and change study materials'],
  ['proctoring:read', 'View proctoring snapshots and events'],
  ['proctoring:review', 'Review and decide on proctoring flags'],
  ['reports:read', 'View reports'],
  ['audit-logs:read', 'View the audit trail'],
  ['system-settings:read', 'View system settings'],
  ['system-settings:manage', 'Create, change and delete system settings'],
] as const;

const GRANTS = [
  ['ORGANIZATION_ADMIN', 'organization:read'],
  ['PORTAL_ADMIN', 'organization:read'],
  ['ORGANIZATION_ADMIN', 'organization:manage'],
  ['ORGANIZATION_ADMIN', 'schools:read'],
  ['PORTAL_ADMIN', 'schools:read'],
  ['SCHOOL_ADMIN', 'schools:read'],
  ['ORGANIZATION_ADMIN', 'schools:manage'],
  ['PORTAL_ADMIN', 'schools:manage'],
  ['ORGANIZATION_ADMIN', 'users:read'],
  ['PORTAL_ADMIN', 'users:read'],
  ['SCHOOL_ADMIN', 'users:read'],
  ['ORGANIZATION_ADMIN', 'users:manage'],
  ['ORGANIZATION_ADMIN', 'students:read'],
  ['PORTAL_ADMIN', 'students:read'],
  ['SCHOOL_ADMIN', 'students:read'],
  ['STUDENT', 'students:read'],
  ['ORGANIZATION_ADMIN', 'students:manage'],
  ['PORTAL_ADMIN', 'students:manage'],
  ['SCHOOL_ADMIN', 'students:manage'],
  ['ORGANIZATION_ADMIN', 'student-categories:read'],
  ['PORTAL_ADMIN', 'student-categories:read'],
  ['SCHOOL_ADMIN', 'student-categories:read'],
  ['ORGANIZATION_ADMIN', 'student-categories:manage'],
  ['PORTAL_ADMIN', 'student-categories:manage'],
  ['ORGANIZATION_ADMIN', 'exams:read'],
  ['PORTAL_ADMIN', 'exams:read'],
  ['SCHOOL_ADMIN', 'exams:read'],
  ['STUDENT', 'exams:read'],
  ['ORGANIZATION_ADMIN', 'exams:manage'],
  ['PORTAL_ADMIN', 'exams:manage'],
  ['ORGANIZATION_ADMIN', 'questions:read'],
  ['PORTAL_ADMIN', 'questions:read'],
  ['ORGANIZATION_ADMIN', 'questions:manage'],
  ['PORTAL_ADMIN', 'questions:manage'],
  ['STUDENT', 'attempts:take'],
  ['ORGANIZATION_ADMIN', 'attempts:read'],
  ['PORTAL_ADMIN', 'attempts:read'],
  ['SCHOOL_ADMIN', 'attempts:read'],
  ['STUDENT', 'attempts:read'],
  ['ORGANIZATION_ADMIN', 'results:read'],
  ['PORTAL_ADMIN', 'results:read'],
  ['SCHOOL_ADMIN', 'results:read'],
  ['STUDENT', 'results:read'],
  ['ORGANIZATION_ADMIN', 'results:publish'],
  ['PORTAL_ADMIN', 'results:publish'],
  ['STUDENT', 'payments:create'],
  ['ORGANIZATION_ADMIN', 'payments:read'],
  ['PORTAL_ADMIN', 'payments:read'],
  ['SCHOOL_ADMIN', 'payments:read'],
  ['STUDENT', 'payments:read'],
  ['ORGANIZATION_ADMIN', 'payments:refund'],
  ['ORGANIZATION_ADMIN', 'study-materials:read'],
  ['PORTAL_ADMIN', 'study-materials:read'],
  ['SCHOOL_ADMIN', 'study-materials:read'],
  ['STUDENT', 'study-materials:read'],
  ['ORGANIZATION_ADMIN', 'study-materials:manage'],
  ['PORTAL_ADMIN', 'study-materials:manage'],
  ['ORGANIZATION_ADMIN', 'proctoring:read'],
  ['PORTAL_ADMIN', 'proctoring:read'],
  ['SCHOOL_ADMIN', 'proctoring:read'],
  ['ORGANIZATION_ADMIN', 'proctoring:review'],
  ['PORTAL_ADMIN', 'proctoring:review'],
  ['ORGANIZATION_ADMIN', 'reports:read'],
  ['PORTAL_ADMIN', 'reports:read'],
  ['SCHOOL_ADMIN', 'reports:read'],
  ['ORGANIZATION_ADMIN', 'audit-logs:read'],
  ['ORGANIZATION_ADMIN', 'system-settings:read'],
  ['ORGANIZATION_ADMIN', 'system-settings:manage'],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  const rows = (pairs: readonly (readonly [string, string])[]) =>
    sql.join(pairs.map(([first, second]) => sql`(${first}, ${second})`));
  await sql`
    insert into permissions (code, description) values ${rows(PERMISSIONS)}
    on conflict (code) do update set description = excluded.description
  `.execute(db);
  await sql`
    insert into role_permissions (role_code, permission_code) values ${rows(GRANTS)}
    on conflict do nothing
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // role_permissions rows go with them (on delete cascade).
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
}
