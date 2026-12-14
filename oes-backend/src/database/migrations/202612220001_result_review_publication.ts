import { type Kysely, sql } from 'kysely';

/**
 * Result review and publication (docs/result-review-api.md):
 * - `results` gains the admin review decision (`review_status` APPROVED | WITHHELD |
 *   DISQUALIFIED, null = no decision yet), who took it, when and why, and the publication that
 *   made it visible. A WITHHELD or DISQUALIFIED decision also keeps `results.status = WITHHELD`,
 *   so every student-facing reader (which already requires PUBLISHED) hides it. Scores and the
 *   evaluation are never touched by a review.
 * - `result_reviews`: one immutable row per decision (append-only: a trigger refuses update and
 *   delete), with the status before and after, and whether it changed the ranking population.
 * - `result_publications`: one publication request of an exam, immediate or scheduled. A
 *   version number is given only when it actually publishes (unique per exam), so a refused or
 *   cancelled request never uses one. At most one SCHEDULED publication per exam.
 * - `result_publication_items`: the results a publication released. `result_id` is unique, so a
 *   result is released (and its student notified) exactly once, whatever retries happen.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table result_publications (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete cascade,
      exam_id uuid not null references exams (id) on delete cascade,
      publication_version integer check (publication_version > 0),
      scope text not null check (scope in ('ALL', 'CATEGORY')),
      category_ids uuid[] not null default '{}',
      status text not null
        check (status in ('SCHEDULED', 'PROCESSING', 'PUBLISHED', 'FAILED', 'CANCELLED')),
      scheduled_at timestamptz,
      published_at timestamptz,
      requested_by uuid references users (id) on delete set null,
      published_by uuid references users (id) on delete set null,
      cancelled_by uuid references users (id) on delete set null,
      cancelled_at timestamptz,
      eligible_count integer not null default 0 check (eligible_count >= 0),
      published_count integer not null default 0 check (published_count >= 0),
      withheld_count integer not null default 0 check (withheld_count >= 0),
      disqualified_count integer not null default 0 check (disqualified_count >= 0),
      failure_code text,
      failure_message varchar(500),
      locked_at timestamptz,
      leaderboard_status text not null default 'PENDING'
        check (leaderboard_status in ('PENDING', 'PUBLISHED', 'SKIPPED', 'FAILED')),
      leaderboard_version integer,
      leaderboard_message varchar(500),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (exam_id, publication_version),
      check (scope = 'ALL' or cardinality(category_ids) > 0),
      check (status <> 'SCHEDULED' or scheduled_at is not null),
      check (status <> 'PUBLISHED' or (published_at is not null and publication_version is not null))
    )
  `.execute(db);
  await sql`
    create unique index result_publications_one_scheduled
      on result_publications (exam_id) where status = 'SCHEDULED'
  `.execute(db);
  await sql`
    create index result_publications_due
      on result_publications (scheduled_at) where status = 'SCHEDULED'
  `.execute(db);
  await sql`
    create index result_publications_exam on result_publications (exam_id, created_at desc)
  `.execute(db);

  await sql`
    create table result_publication_items (
      publication_id uuid not null references result_publications (id) on delete cascade,
      result_id uuid not null references results (id) on delete cascade,
      organization_id uuid not null references organizations (id) on delete cascade,
      exam_id uuid not null references exams (id) on delete cascade,
      attempt_id uuid not null references exam_attempts (id) on delete cascade,
      student_id uuid not null references users (id) on delete cascade,
      published_at timestamptz not null,
      notified_at timestamptz,
      notify_attempts integer not null default 0,
      primary key (publication_id, result_id),
      unique (result_id)
    )
  `.execute(db);
  await sql`
    create index result_publication_items_to_notify
      on result_publication_items (published_at) where notified_at is null
  `.execute(db);

  await sql`
    alter table results
      add column review_status text
        check (review_status in ('APPROVED', 'WITHHELD', 'DISQUALIFIED')),
      add column reviewed_at timestamptz,
      add column reviewed_by uuid references users (id) on delete set null,
      add column review_reason varchar(500),
      add column publication_id uuid references result_publications (id) on delete set null
  `.execute(db);
  await sql`
    create index results_exam_review_status on results (exam_id, review_status)
  `.execute(db);

  await sql`
    create table result_reviews (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete cascade,
      exam_id uuid not null references exams (id) on delete cascade,
      attempt_id uuid not null references exam_attempts (id) on delete cascade,
      result_id uuid not null references results (id) on delete cascade,
      reviewer_id uuid not null references users (id) on delete restrict,
      decision text not null check (decision in ('APPROVE', 'WITHHOLD', 'DISQUALIFY')),
      reason varchar(500),
      previous_status text not null,
      new_status text not null,
      population_changed boolean not null default false,
      created_at timestamptz not null default now(),
      check (decision = 'APPROVE' or length(trim(coalesce(reason, ''))) > 0)
    )
  `.execute(db);
  await sql`
    create index result_reviews_attempt on result_reviews (attempt_id, created_at desc)
  `.execute(db);
  await sql`
    create index result_reviews_exam_population
      on result_reviews (exam_id, created_at desc) where population_changed
  `.execute(db);
  await sql`
    create function result_reviews_append_only() returns trigger language plpgsql as $$
    begin
      raise exception 'result reviews are append-only';
    end;
    $$
  `.execute(db);
  await sql`
    create trigger result_reviews_no_change before update or delete on result_reviews
      for each row execute function result_reviews_append_only()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists result_reviews`.execute(db);
  await sql`drop function if exists result_reviews_append_only()`.execute(db);
  await sql`drop index if exists results_exam_review_status`.execute(db);
  await sql`
    alter table results
      drop column if exists publication_id,
      drop column if exists review_reason,
      drop column if exists reviewed_by,
      drop column if exists reviewed_at,
      drop column if exists review_status
  `.execute(db);
  await sql`drop table if exists result_publication_items`.execute(db);
  await sql`drop table if exists result_publications`.execute(db);
}
