import { type Kysely, sql } from 'kysely';

/**
 * Exam submission (docs/exam-submission-api.md): one finalization flow for manual, timeout and
 * proctor-forced submissions, with exactly one submission, receipt and receipt email per attempt.
 *
 * - `exam_attempts`: the new terminal status FORCED_SUBMITTED, why/who/when it was forced and the
 *   proctoring policy captured at start. `submission_type` becomes MANUAL | TIMEOUT |
 *   PROCTOR_FORCED (the client-side "AUTO" of the runner migration is normalized).
 * - `exam_submissions`: the one final submission of an attempt (unique `attempt_id`).
 * - `exam_submission_receipts`: its receipt (unique `submission_id` and `receipt_number`).
 * - `exam_submission_idempotency`: a retried request returns the stored response.
 * - `exam_template_versions.proctoring_policy`: the per-template proctoring policy.
 * - Permission `attempts:force-submit` (Organization and Portal Admin), mirrored in
 *   `src/modules/auth/permission-matrix.ts`.
 * - A default active `EXAM_SUBMISSION_RECEIPT` email template for every organization.
 */
const PERMISSION = 'attempts:force-submit';

const RECEIPT_SUBJECT = 'Your exam submission receipt: {{receiptNumber}}';
const RECEIPT_TEXT = `Hello {{studentName}},

Your exam "{{examName}}" was submitted ({{submissionType}}) on {{submittedAt}}.

Receipt number: {{receiptNumber}}
Submission ID: {{submissionId}}
Answered: {{answered}}
Unanswered: {{unanswered}}
Marked for review: {{markedForReview}}

Results will be published after review. Please keep this receipt for your records.`;
const RECEIPT_HTML = `<p>Hello {{studentName}},</p>
<p>Your exam <strong>{{examName}}</strong> was submitted ({{submissionType}}) on {{submittedAt}}.</p>
<ul>
<li>Receipt number: <strong>{{receiptNumber}}</strong></li>
<li>Submission ID: {{submissionId}}</li>
<li>Answered: {{answered}}</li>
<li>Unanswered: {{unanswered}}</li>
<li>Marked for review: {{markedForReview}}</li>
</ul>
<p>Results will be published after review. Please keep this receipt for your records.</p>`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- exam_attempts ---------------------------------------------------------------------------
  await sql`
    alter table exam_attempts
      drop constraint ck_exam_attempts_status,
      drop constraint ck_exam_attempts_submitted,
      drop constraint ck_exam_attempts_submission_type
  `.execute(db);
  await sql`
    update exam_attempts
    set submission_type = case when status = 'AUTO_SUBMITTED' then 'TIMEOUT' else 'MANUAL' end
    where submission_type = 'AUTO'
  `.execute(db);
  await sql`
    alter table exam_attempts
      add column forced_reason varchar(500),
      add column forced_by uuid references users (id) on delete set null,
      add column forced_at timestamptz,
      add column proctoring_policy jsonb,
      add constraint ck_exam_attempts_status
        check (status in ('IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED',
          'ABANDONED', 'DISQUALIFIED')),
      add constraint ck_exam_attempts_submitted
        check (status not in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED')
          or submitted_at is not null),
      add constraint ck_exam_attempts_submission_type
        check (submission_type is null
          or submission_type in ('MANUAL', 'TIMEOUT', 'PROCTOR_FORCED')),
      add constraint ck_exam_attempts_forced
        check (status <> 'FORCED_SUBMITTED' or (forced_reason is not null and forced_at is not null))
  `.execute(db);
  await sql`alter table exam_template_versions add column proctoring_policy jsonb`.execute(db);

  // --- submissions, receipts, idempotency --------------------------------------------------------
  await sql`create sequence exam_receipt_number_seq start with 1`.execute(db);
  await db.schema
    .createTable('exam_submissions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('organization_id', 'uuid', (col) =>
      col.notNull().references('organizations.id').onDelete('restrict'),
    )
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('exam_attempts.id').onDelete('restrict'),
    )
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('student_profiles.user_id').onDelete('restrict'),
    )
    .addColumn('submission_type', 'text', (col) => col.notNull())
    .addColumn('submitted_at', 'timestamptz', (col) => col.notNull())
    .addColumn('receipt_number', 'varchar(30)', (col) => col.notNull())
    .addColumn('actor_type', 'text', (col) => col.notNull())
    .addColumn('actor_id', 'uuid')
    .addColumn('reason', 'varchar(500)')
    .addColumn('answered_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('unanswered_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('marked_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    // The guarantee: one final submission per attempt.
    .addUniqueConstraint('uq_exam_submissions_attempt_id', ['attempt_id'])
    .addUniqueConstraint('uq_exam_submissions_receipt_number', ['receipt_number'])
    .addCheckConstraint(
      'ck_exam_submissions_type',
      sql`submission_type in ('MANUAL', 'TIMEOUT', 'PROCTOR_FORCED')`,
    )
    .addCheckConstraint(
      'ck_exam_submissions_actor',
      sql`actor_type in ('STUDENT', 'SYSTEM', 'PROCTOR')`,
    )
    .addCheckConstraint(
      'ck_exam_submissions_counts',
      sql`answered_count >= 0 and unanswered_count >= 0 and marked_count >= 0`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_submissions_student')
    .on('exam_submissions')
    .columns(['student_id', 'submitted_at'])
    .execute();

  await db.schema
    .createTable('exam_submission_receipts')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('submission_id', 'uuid', (col) =>
      col.notNull().references('exam_submissions.id').onDelete('cascade'),
    )
    .addColumn('receipt_number', 'varchar(30)', (col) => col.notNull())
    .addColumn('generated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('document_url', 'varchar(500)')
    .addUniqueConstraint('uq_exam_submission_receipts_submission_id', ['submission_id'])
    .addUniqueConstraint('uq_exam_submission_receipts_receipt_number', ['receipt_number'])
    .execute();

  await db.schema
    .createTable('exam_submission_idempotency')
    .addColumn('idempotency_key', 'varchar(100)', (col) => col.primaryKey())
    .addColumn('attempt_id', 'uuid', (col) =>
      col.notNull().references('exam_attempts.id').onDelete('cascade'),
    )
    .addColumn('submission_id', 'uuid', (col) =>
      col.notNull().references('exam_submissions.id').onDelete('cascade'),
    )
    .addColumn('request_type', 'text', (col) => col.notNull())
    .addColumn('response_payload', 'jsonb', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_exam_submission_idempotency_type',
      sql`request_type in ('SUBMIT', 'FORCE_SUBMIT')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_exam_submission_idempotency_attempt')
    .on('exam_submission_idempotency')
    .column('attempt_id')
    .execute();

  // Attempts finished before this migration get their submission and receipt, so every finished
  // attempt has exactly one of each.
  await sql`
    with finished as (
      select a.id, a.organization_id, a.student_id, a.submitted_at, a.status,
             coalesce(a.submission_type,
                      case when a.status = 'AUTO_SUBMITTED' then 'TIMEOUT' else 'MANUAL' end) as type,
             (select count(*) from exam_attempt_questions q where q.attempt_id = a.id) as total,
             (select count(*) from attempt_answers x
               where x.attempt_id = a.id and x.answered_at is not null) as answered,
             (select count(*) from attempt_answers x
               where x.attempt_id = a.id and x.is_marked_for_review) as marked
      from exam_attempts a
      where a.status in ('SUBMITTED', 'AUTO_SUBMITTED') and a.submitted_at is not null
      order by a.submitted_at, a.id
    ),
    numbered as (
      select f.*, 'REC-' || extract(year from f.submitted_at)::int::text || '-'
                  || lpad(nextval('exam_receipt_number_seq')::text, 6, '0') as receipt
      from finished f
    ),
    inserted as (
      insert into exam_submissions
        (organization_id, attempt_id, student_id, submission_type, submitted_at, receipt_number,
         actor_type, answered_count, unanswered_count, marked_count)
      select organization_id, id, student_id, type, submitted_at, receipt,
             case when type = 'TIMEOUT' then 'SYSTEM' else 'STUDENT' end,
             answered::int, greatest(total - answered, 0)::int, marked::int
      from numbered
      returning id, receipt_number, submitted_at
    )
    insert into exam_submission_receipts (submission_id, receipt_number, generated_at)
    select id, receipt_number, submitted_at from inserted
  `.execute(db);

  // --- permission -----------------------------------------------------------------------------
  await sql`
    insert into permissions (code, description)
    values (${PERMISSION}, 'Force-submit a running exam attempt (proctoring action)')
  `.execute(db);
  await sql`
    insert into role_permissions (role_code, permission_code)
    values ('ORGANIZATION_ADMIN', ${PERMISSION}), ('PORTAL_ADMIN', ${PERMISSION})
  `.execute(db);

  // --- default receipt email template ----------------------------------------------------------
  await sql`
    insert into email_templates (organization_id, name, event_type, language)
    select o.id, 'Exam submission receipt', 'EXAM_SUBMISSION_RECEIPT', 'en'
    from organizations o
    where not exists (
      select 1 from email_templates t
      where t.organization_id = o.id and t.event_type = 'EXAM_SUBMISSION_RECEIPT'
        and t.language = 'en'
    )
  `.execute(db);
  await sql`
    insert into email_template_versions
      (template_id, version, subject, html_body, text_body, status, activated_at)
    select t.id, 1, ${RECEIPT_SUBJECT}, ${RECEIPT_HTML}, ${RECEIPT_TEXT}, 'ACTIVE', now()
    from email_templates t
    where t.event_type = 'EXAM_SUBMISSION_RECEIPT' and t.language = 'en'
      and not exists (select 1 from email_template_versions v where v.template_id = t.id)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    delete from email_notifications where event_type = 'EXAM_SUBMISSION_RECEIPT'
  `.execute(db);
  await sql`
    delete from email_template_versions where template_id in (
      select id from email_templates where event_type = 'EXAM_SUBMISSION_RECEIPT')
  `.execute(db);
  await sql`delete from email_templates where event_type = 'EXAM_SUBMISSION_RECEIPT'`.execute(db);
  await sql`delete from permissions where code = ${PERMISSION}`.execute(db);
  await db.schema.dropTable('exam_submission_idempotency').execute();
  await db.schema.dropTable('exam_submission_receipts').execute();
  await db.schema.dropTable('exam_submissions').execute();
  await sql`drop sequence exam_receipt_number_seq`.execute(db);
  await sql`alter table exam_template_versions drop column proctoring_policy`.execute(db);
  await sql`
    update exam_attempts set status = 'SUBMITTED' where status = 'FORCED_SUBMITTED'
  `.execute(db);
  await sql`
    update exam_attempts set submission_type = 'MANUAL' where submission_type = 'PROCTOR_FORCED'
  `.execute(db);
  await sql`
    alter table exam_attempts
      drop constraint ck_exam_attempts_forced,
      drop constraint ck_exam_attempts_submission_type,
      drop constraint ck_exam_attempts_submitted,
      drop constraint ck_exam_attempts_status,
      drop column proctoring_policy,
      drop column forced_at,
      drop column forced_by,
      drop column forced_reason
  `.execute(db);
  await sql`
    alter table exam_attempts
      add constraint ck_exam_attempts_status
        check (status in ('IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'ABANDONED',
          'DISQUALIFIED')),
      add constraint ck_exam_attempts_submitted
        check (status not in ('SUBMITTED', 'AUTO_SUBMITTED') or submitted_at is not null),
      add constraint ck_exam_attempts_submission_type
        check (submission_type is null or submission_type in ('MANUAL', 'AUTO', 'TIMEOUT'))
  `.execute(db);
}
