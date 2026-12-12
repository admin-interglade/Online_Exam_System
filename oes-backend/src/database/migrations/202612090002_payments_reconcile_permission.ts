import { type Kysely, sql } from 'kysely';

/**
 * Payment reconciliation permission (ticket "Payment webhooks and daily reconciliation"): reading
 * reconciliation runs and mismatches and starting a manual run. Organization Admin only. Mirrored
 * in `src/modules/auth/permission-matrix.ts`.
 */
const PERMISSIONS = [
  [
    'payments:reconcile',
    'View reconciliation runs and mismatches; start a reconciliation',
    ['ORGANIZATION_ADMIN'],
  ],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`insert into permissions (code, description) values ${rows}`.execute(db);
  const grants = sql.join(
    PERMISSIONS.flatMap(([code, , roles]) => roles.map((role) => sql`(${role}, ${code})`)),
  );
  await sql`insert into role_permissions (role_code, permission_code) values ${grants}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // role_permissions rows go with the permissions (on delete cascade).
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
}
