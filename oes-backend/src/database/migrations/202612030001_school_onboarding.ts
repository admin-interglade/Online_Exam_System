import { type Kysely, sql } from 'kysely';

/**
 * School onboarding (Portal Admin school management epic, ADR 0008).
 *
 * - `school_logos` (schools module): uploaded logo files. The bytes live in object storage under
 *   a generated key; this row is the secure reference a school points to.
 * - `schools` gains code, board, address, state, contact person, email, phone, logo, grades
 *   and the client's onboarding request id (retries of one create return the same school).
 *   Rows created before this migration get a generated code; their other new columns stay null
 *   until an admin edits them.
 * - `account_invitations` (auth module): one invitation per provisioned admin account. Only the
 *   SHA-256 of the emailed token is stored. Resending rotates the token.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('school_logos')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) =>
      col.notNull().references('organizations.id').onDelete('cascade'),
    )
    .addColumn('storage_key', 'varchar(200)', (col) => col.notNull().unique())
    .addColumn('content_type', 'varchar(50)', (col) => col.notNull())
    .addColumn('size_bytes', 'integer', (col) => col.notNull())
    .addColumn('sha256', 'char(64)', (col) => col.notNull())
    .addColumn('uploaded_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_school_logos_content_type',
      sql`content_type in ('image/png', 'image/jpeg', 'image/webp')`,
    )
    .addCheckConstraint('ck_school_logos_size', sql`size_bytes > 0`)
    .execute();

  await sql`
    alter table schools
      add column code varchar(20) not null
        default ('SCH-' || upper(substr(md5(gen_random_uuid()::text), 1, 8))),
      add column board varchar(30),
      add column address varchar(500),
      add column state varchar(100),
      add column contact_person varchar(100),
      add column email varchar(254),
      add column phone varchar(20),
      add column logo_id uuid references school_logos (id) on delete set null,
      add column grades smallint[],
      add column onboarding_request_id uuid,
      add constraint ck_schools_code_format check (code ~ '^[A-Z0-9][A-Z0-9-]{2,19}$'),
      add constraint ck_schools_board check (board is null or board in
        ('CBSE', 'CISCE', 'STATE_BOARD', 'IB', 'CAMBRIDGE', 'NIOS', 'OTHER')),
      add constraint ck_schools_email_lower check (email is null or email = lower(email)),
      add constraint ck_schools_grades check (grades is null or (
        cardinality(grades) between 1 and 12
        and grades <@ array[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]))
  `.execute(db);

  // Codes are unique per organization (always stored upper case).
  await sql`create unique index uq_schools_organization_code on schools (organization_id, code)`.execute(
    db,
  );
  // A retried create with the same request id finds the school it already created.
  await sql`
    create unique index uq_schools_onboarding_request
      on schools (organization_id, onboarding_request_id) where onboarding_request_id is not null
  `.execute(db);
  // The management list filters by status, board, state and city within one organization.
  await db.schema
    .createIndex('ix_schools_organization_created_at')
    .on('schools')
    .columns(['organization_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('account_invitations')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('user_id', 'uuid', (col) =>
      col.notNull().unique().references('users.id').onDelete('cascade'),
    )
    .addColumn('organization_id', 'uuid', (col) => col.notNull())
    .addColumn('school_id', 'uuid', (col) => col.references('schools.id').onDelete('cascade'))
    .addColumn('token_hash', 'char(64)', (col) => col.notNull().unique())
    .addColumn('status', 'varchar(20)', (col) => col.notNull().defaultTo('PENDING'))
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('send_count', 'smallint', (col) => col.notNull().defaultTo(0))
    .addColumn('last_sent_at', 'timestamptz')
    .addColumn('last_failure_at', 'timestamptz')
    .addColumn('accepted_at', 'timestamptz')
    .addColumn('invited_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_account_invitations_status',
      sql`status in ('PENDING', 'SENT', 'FAILED', 'ACCEPTED')`,
    )
    .addCheckConstraint('ck_account_invitations_send_count', sql`send_count >= 0`)
    .execute();

  await db.schema
    .createIndex('ix_account_invitations_school')
    .on('account_invitations')
    .columns(['school_id'])
    .execute();

  await sql`
    create trigger trg_account_invitations_updated_at before update on account_invitations
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('account_invitations').execute();
  await db.schema.dropIndex('ix_schools_organization_created_at').execute();
  await sql`
    alter table schools
      drop column onboarding_request_id,
      drop column grades,
      drop column logo_id,
      drop column phone,
      drop column email,
      drop column contact_person,
      drop column state,
      drop column address,
      drop column board,
      drop column code
  `.execute(db);
  await db.schema.dropTable('school_logos').execute();
}
