import { type Kysely, sql } from 'kysely';

/**
 * Login, sessions and role-based access (OES-35), owned by the auth module.
 *
 * - `users`: optional username, display name, lockout and last-login fields, and the
 *   DISABLED status.
 * - RBAC: `roles`, `permissions`, `role_permissions` (reference data, seeded here) and
 *   `user_roles`, replacing the single `users.role` column (existing rows are migrated).
 * - `auth_sessions`: server-side sessions. Only the SHA-256 of the opaque token is stored.
 * - `login_events`: one row per login attempt. Never stores passwords, hashes or tokens.
 */

const ROLES = [
  ['STUDENT', 'Student'],
  ['SCHOOL_ADMIN', 'School Admin'],
  ['PORTAL_ADMIN', 'Portal Admin'],
  ['ORGANIZATION_ADMIN', 'Organization Admin'],
] as const;

const PERMISSIONS = [
  ['student-dashboard:view', 'Open the student dashboard'],
  ['school-admin-dashboard:view', 'Open the school admin dashboard'],
  ['portal-admin-dashboard:view', 'Open the portal admin dashboard'],
  ['organization-admin-dashboard:view', 'Open the organization admin dashboard'],
] as const;

const ROLE_PERMISSIONS = [
  ['STUDENT', 'student-dashboard:view'],
  ['SCHOOL_ADMIN', 'school-admin-dashboard:view'],
  ['PORTAL_ADMIN', 'portal-admin-dashboard:view'],
  ['ORGANIZATION_ADMIN', 'organization-admin-dashboard:view'],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- users ---------------------------------------------------------------------------
  await db.schema
    .alterTable('users')
    .addColumn('username', 'varchar(50)')
    .addColumn('display_name', 'varchar(100)')
    .addColumn('failed_login_count', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('last_failed_login_at', 'timestamptz')
    .addColumn('locked_until', 'timestamptz')
    .addColumn('last_login_at', 'timestamptz')
    .execute();
  await sql`
    alter table users
      add constraint ck_users_username_format
        check (username is null or username ~ '^[a-z][a-z0-9._-]{2,49}$'),
      add constraint ck_users_failed_login_count check (failed_login_count >= 0),
      drop constraint ck_users_status,
      add constraint ck_users_status
        check (status in ('PENDING_PAYMENT', 'ACTIVE', 'SUSPENDED', 'DISABLED'))
  `.execute(db);
  await sql`create unique index uq_users_username on users (username) where username is not null`.execute(
    db,
  );

  // --- RBAC ----------------------------------------------------------------------------
  await db.schema
    .createTable('roles')
    .addColumn('code', 'text', (col) => col.primaryKey())
    .addColumn('name', 'varchar(100)', (col) => col.notNull())
    .execute();
  await db.schema
    .createTable('permissions')
    .addColumn('code', 'text', (col) => col.primaryKey())
    .addColumn('description', 'varchar(200)', (col) => col.notNull())
    .addCheckConstraint(
      'ck_permissions_code_format',
      sql`code ~ '^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$'`,
    )
    .execute();
  await db.schema
    .createTable('role_permissions')
    .addColumn('role_code', 'text', (col) =>
      col.notNull().references('roles.code').onDelete('cascade'),
    )
    .addColumn('permission_code', 'text', (col) =>
      col.notNull().references('permissions.code').onDelete('cascade'),
    )
    .addPrimaryKeyConstraint('pk_role_permissions', ['role_code', 'permission_code'])
    .execute();
  await db.schema
    .createTable('user_roles')
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('role_code', 'text', (col) =>
      col.notNull().references('roles.code').onDelete('restrict'),
    )
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('pk_user_roles', ['user_id', 'role_code'])
    .execute();
  await db.schema
    .createIndex('ix_user_roles_role_code')
    .on('user_roles')
    .column('role_code')
    .execute();
  await db.schema
    .createIndex('ix_role_permissions_permission_code')
    .on('role_permissions')
    .column('permission_code')
    .execute();

  const rows = (pairs: readonly (readonly [string, string])[]) =>
    sql.join(pairs.map(([first, second]) => sql`(${first}, ${second})`));
  await sql`insert into roles (code, name) values ${rows(ROLES)}`.execute(db);
  await sql`insert into permissions (code, description) values ${rows(PERMISSIONS)}`.execute(db);
  await sql`
    insert into role_permissions (role_code, permission_code) values ${rows(ROLE_PERMISSIONS)}
  `.execute(db);

  // Move the single role column into user_roles, then drop it.
  await sql`insert into user_roles (user_id, role_code) select id, role from users`.execute(db);
  await sql`alter table users drop constraint ck_users_role, drop column role`.execute(db);

  // --- sessions ------------------------------------------------------------------------
  await db.schema
    .createTable('auth_sessions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('token_hash', 'char(64)', (col) => col.notNull())
    .addColumn('remember_me', 'boolean', (col) => col.notNull())
    .addColumn('idle_timeout_minutes', 'integer', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('last_seen_at', 'timestamptz', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('revoked_at', 'timestamptz')
    .addColumn('revoked_reason', 'text')
    .addColumn('ip', 'varchar(64)')
    .addColumn('user_agent', 'varchar(512)')
    .addUniqueConstraint('uq_auth_sessions_token_hash', ['token_hash'])
    .addCheckConstraint(
      'ck_auth_sessions_revoked_reason',
      sql`revoked_reason is null or revoked_reason in ('LOGOUT', 'ROTATED', 'EXPIRED', 'ACCOUNT_INACTIVE', 'ADMIN')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_auth_sessions_user_id')
    .on('auth_sessions')
    .columns(['user_id', 'created_at'])
    .execute();

  // --- login audit ---------------------------------------------------------------------
  await db.schema
    .createTable('login_events')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('user_id', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('identifier_type', 'text', (col) => col.notNull())
    .addColumn('result', 'text', (col) => col.notNull())
    .addColumn('failure_reason', 'text')
    .addColumn('role', 'text')
    .addColumn('remember_me', 'boolean', (col) => col.notNull())
    .addColumn('ip', 'varchar(64)')
    .addColumn('user_agent', 'varchar(512)')
    .addColumn('correlation_id', 'varchar(128)')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_login_events_identifier_type',
      sql`identifier_type in ('email', 'mobile', 'username')`,
    )
    .addCheckConstraint('ck_login_events_result', sql`result in ('SUCCESS', 'FAILURE')`)
    .addCheckConstraint(
      'ck_login_events_failure_reason',
      sql`(result = 'SUCCESS' and failure_reason is null) or (result = 'FAILURE' and failure_reason in
        ('INVALID_CREDENTIALS', 'ACCOUNT_LOCKED', 'ACCOUNT_DISABLED', 'VERIFICATION_REQUIRED', 'NO_ROLE'))`,
    )
    .execute();
  await db.schema
    .createIndex('ix_login_events_user_created_at')
    .on('login_events')
    .columns(['user_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_login_events_created_at')
    .on('login_events')
    .column('created_at')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('login_events').execute();
  await db.schema.dropTable('auth_sessions').execute();

  await sql`alter table users add column role text`.execute(db);
  await sql`
    update users set role = coalesce(
      (select role_code from user_roles where user_roles.user_id = users.id
        order by array_position(array['ORGANIZATION_ADMIN','PORTAL_ADMIN','SCHOOL_ADMIN','STUDENT'], role_code)
        limit 1),
      'STUDENT')
  `.execute(db);
  await sql`
    alter table users
      alter column role set not null,
      add constraint ck_users_role
        check (role in ('STUDENT', 'SCHOOL_ADMIN', 'PORTAL_ADMIN', 'ORGANIZATION_ADMIN'))
  `.execute(db);

  await db.schema.dropTable('user_roles').execute();
  await db.schema.dropTable('role_permissions').execute();
  await db.schema.dropTable('permissions').execute();
  await db.schema.dropTable('roles').execute();

  await sql`drop index uq_users_username`.execute(db);
  await sql`update users set status = 'SUSPENDED' where status = 'DISABLED'`.execute(db);
  await sql`
    alter table users
      drop constraint ck_users_username_format,
      drop constraint ck_users_failed_login_count,
      drop constraint ck_users_status,
      add constraint ck_users_status check (status in ('PENDING_PAYMENT', 'ACTIVE', 'SUSPENDED'))
  `.execute(db);
  await db.schema
    .alterTable('users')
    .dropColumn('username')
    .dropColumn('display_name')
    .dropColumn('failed_login_count')
    .dropColumn('last_failed_login_at')
    .dropColumn('locked_until')
    .dropColumn('last_login_at')
    .execute();
}
