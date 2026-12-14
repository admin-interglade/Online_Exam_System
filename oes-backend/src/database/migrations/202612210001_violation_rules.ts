import { type Kysely, sql } from 'kysely';

/**
 * Configurable proctoring violation rules (docs/proctoring-rules-api.md):
 * - `exam_template_versions.violation_rules`: the version's rules (null = the simple
 *   `proctoring_policy`), locked with the version on publish like every other column.
 * - `exam_attempts`: the rules captured at start (null = derived from `proctoring_policy`), the
 *   integrity score (100 down to 0), the review flag and the pause state (`paused_at` set while
 *   paused; the deadline moves by the paused time on resume).
 * - `proctoring_events`: each event's weight and the score after it (written once, with the event).
 * - `proctoring_rule_evaluations`: every threshold an attempt reached, with what was done
 *   (APPLIED, or SKIPPED and why). Unique per attempt and threshold, so a replayed or concurrent
 *   event can never trigger the same action twice. Append-only like the event log; the retention
 *   job removes rows past `retention_until`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table exam_template_versions add column violation_rules jsonb`.execute(db);

  await sql`
    alter table exam_attempts
      add column violation_rules jsonb,
      add column integrity_score numeric(5, 2) not null default 100,
      add column proctoring_review_status text not null default 'NONE',
      add column flagged_at timestamptz,
      add column paused_at timestamptz,
      add column pause_reason varchar(200),
      add column pause_count integer not null default 0,
      add constraint ck_exam_attempts_integrity_score
        check (integrity_score >= 0 and integrity_score <= 100),
      add constraint ck_exam_attempts_review_status
        check (proctoring_review_status in ('NONE', 'FLAGGED'))
  `.execute(db);
  await sql`
    create index ix_exam_attempts_proctoring_review on exam_attempts (organization_id, started_at)
    where proctoring_review_status = 'FLAGGED' or paused_at is not null
  `.execute(db);

  await sql`
    alter table proctoring_events
      add column weight numeric(5, 2),
      add column score_after numeric(5, 2)
  `.execute(db);

  await sql`
    create table proctoring_rule_evaluations (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id),
      attempt_id uuid not null references exam_attempts (id) on delete cascade,
      threshold_id varchar(40) not null,
      metric text not null,
      event_type text,
      threshold_value numeric(6, 2) not null,
      observed_value numeric(6, 2) not null,
      action text not null,
      outcome text not null,
      outcome_reason text,
      message varchar(200),
      -- The event that reached the threshold (no foreign key: the event log is purged on its own).
      triggering_event_id uuid,
      score_after numeric(5, 2) not null,
      rules_source text not null,
      retention_until timestamptz not null,
      created_at timestamptz not null default now(),
      constraint ux_proctoring_rule_evaluations_threshold unique (attempt_id, threshold_id),
      constraint ck_proctoring_rule_evaluations_metric
        check (metric in ('EVENT_COUNT', 'VIOLATION_COUNT', 'SCORE_AT_OR_BELOW')),
      constraint ck_proctoring_rule_evaluations_action
        check (action in ('WARN', 'FINAL_WARNING', 'FLAG_FOR_REVIEW', 'PAUSE', 'AUTO_SUBMIT')),
      constraint ck_proctoring_rule_evaluations_outcome check (outcome in ('APPLIED', 'SKIPPED')),
      constraint ck_proctoring_rule_evaluations_source
        check (rules_source in ('TEMPLATE_RULES', 'PROCTORING_POLICY'))
    )
  `.execute(db);
  await sql`
    create index ix_proctoring_rule_evaluations_retention
      on proctoring_rule_evaluations (retention_until)
  `.execute(db);
  await sql`
    create or replace function reject_proctoring_log_change() returns trigger
    language plpgsql as $$
    begin
      if tg_op = 'DELETE' and current_setting('oes.proctoring_purge', true) = 'on' then
        return old;
      end if;
      raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
    end;
    $$
  `.execute(db);
  await sql`
    create trigger trg_proctoring_rule_evaluations_append_only
    before update or delete on proctoring_rule_evaluations
    for each row execute function reject_proctoring_log_change()
  `.execute(db);
  await sql`
    create trigger trg_proctoring_rule_evaluations_no_truncate
    before truncate on proctoring_rule_evaluations
    for each statement execute function reject_proctoring_log_change()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table proctoring_rule_evaluations`.execute(db);
  await sql`drop function reject_proctoring_log_change()`.execute(db);
  await sql`
    alter table proctoring_events drop column score_after, drop column weight
  `.execute(db);
  await sql`drop index ix_exam_attempts_proctoring_review`.execute(db);
  await sql`
    alter table exam_attempts
      drop constraint ck_exam_attempts_review_status,
      drop constraint ck_exam_attempts_integrity_score,
      drop column pause_count,
      drop column pause_reason,
      drop column paused_at,
      drop column flagged_at,
      drop column proctoring_review_status,
      drop column integrity_score,
      drop column violation_rules
  `.execute(db);
  await sql`alter table exam_template_versions drop column violation_rules`.execute(db);
}
