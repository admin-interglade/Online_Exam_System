import { type Kysely, sql } from 'kysely';

/**
 * Question bank review (docs/question-bank-api.md).
 *
 * Bulk import saves questions as PENDING_REVIEW, but only APPROVED questions may enter a template
 * or an exam paper (migration 202612070002), and nothing could approve them. This adds:
 *
 * - `questions.reviewed_by` / `reviewed_at` / `review_reason`: the latest review decision. A
 *   REJECTED question always has a reason. Earlier decisions are in the audit trail.
 * - `questions:review` (Portal Admin + Organization Admin): approve or reject questions. Mirrored in
 *   `src/modules/auth/permission-matrix.ts`.
 * - An index for the review queue's most common filter (status + category, newest first).
 */
const PERMISSIONS = [
  [
    'questions:review',
    'Approve or reject questions in the question bank',
    ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN'],
  ],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('questions')
    .addColumn('reviewed_by', 'uuid', (col) => col.references('users.id').onDelete('set null'))
    .addColumn('reviewed_at', 'timestamptz')
    .addColumn('review_reason', 'varchar(500)')
    .execute();
  await sql`
    alter table questions add constraint ck_questions_rejected_reason
      check (review_status <> 'REJECTED' or (review_reason is not null and btrim(review_reason) <> ''))
  `.execute(db);
  await sql`
    create index ix_questions_review_queue
      on questions (organization_id, review_status, category_id, created_at desc)
  `.execute(db);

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
  await sql`drop index if exists ix_questions_review_queue`.execute(db);
  await sql`alter table questions drop constraint if exists ck_questions_rejected_reason`.execute(
    db,
  );
  await db.schema
    .alterTable('questions')
    .dropColumn('reviewed_by')
    .dropColumn('reviewed_at')
    .dropColumn('review_reason')
    .execute();
}
