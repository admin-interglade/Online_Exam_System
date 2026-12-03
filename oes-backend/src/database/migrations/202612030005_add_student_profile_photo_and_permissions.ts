import { type Kysely, sql } from 'kysely';

/**
 * Student profile (R8, R9) and notification centre.
 *
 * - Photo reference on `student_profiles`: the object lives in private object storage under a
 *   generated key; the row keeps the key, the sniffed content type, size and SHA-256 (audit, and
 *   the future proctoring identity match reads the same reference). All columns are null until a
 *   photo is set.
 * - STUDENT permissions, mirrored in `src/modules/auth/permission-matrix.ts`.
 */
const PERMISSIONS = [
  ['student-profile:update', 'Update own contact details, address and photo'],
  ['notifications:read', 'View own notifications'],
  ['notifications:update', 'Mark own notifications as read'],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('student_profiles')
    .addColumn('photo_storage_key', 'text')
    .addColumn('photo_content_type', 'varchar(50)')
    .addColumn('photo_size_bytes', 'integer')
    .addColumn('photo_sha256', 'char(64)')
    .addColumn('photo_updated_at', 'timestamptz')
    .execute();
  // All-or-nothing: a half-described photo can never be served or matched.
  await sql`
    alter table student_profiles add constraint ck_student_profiles_photo check (
      (photo_storage_key is null and photo_content_type is null and photo_size_bytes is null
        and photo_sha256 is null and photo_updated_at is null)
      or (photo_storage_key is not null and photo_content_type is not null
        and photo_size_bytes > 0 and photo_sha256 is not null and photo_updated_at is not null)
    )
  `.execute(db);

  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`insert into permissions (code, description) values ${rows}`.execute(db);
  const grants = sql.join(PERMISSIONS.map(([code]) => sql`('STUDENT', ${code})`));
  await sql`insert into role_permissions (role_code, permission_code) values ${grants}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // role_permissions rows go with the permissions (on delete cascade).
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await sql`alter table student_profiles drop constraint ck_student_profiles_photo`.execute(db);
  await db.schema
    .alterTable('student_profiles')
    .dropColumn('photo_storage_key')
    .dropColumn('photo_content_type')
    .dropColumn('photo_size_bytes')
    .dropColumn('photo_sha256')
    .dropColumn('photo_updated_at')
    .execute();
}
