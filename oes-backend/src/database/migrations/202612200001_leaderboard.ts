import { type Kysely, sql } from 'kysely';

/**
 * Leaderboard (docs/leaderboard-api.md):
 * - `leaderboard_rules`: versioned tie-breaking rules per organization and exam level. A save
 *   is a new version; the previous one becomes SUPERSEDED. Never updated in place otherwise.
 * - `leaderboard_snapshots`: one ranking calculation of an organization's exam cycle and level
 *   (`ranking_version` counts up per group). It keeps a copy of the rules it used, so a later
 *   rule change can never alter a calculated or published ranking. At most one CALCULATING and
 *   one PUBLISHED snapshot per group (partial unique indexes).
 * - `leaderboard_entries`: the ranked rows of a snapshot, with overall, school, category and
 *   region ranks pre-calculated. Append-only: a trigger refuses updates.
 * Permissions are the existing `results:read` / `results:publish`; no new codes.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table leaderboard_rules (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete cascade,
      exam_level_id uuid not null references exam_levels (id) on delete cascade,
      exam_id uuid references exams (id) on delete set null,
      rule_version integer not null check (rule_version > 0),
      rules jsonb not null check (jsonb_typeof(rules) = 'array'),
      status text not null default 'ACTIVE' check (status in ('ACTIVE', 'SUPERSEDED')),
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default now(),
      unique (organization_id, exam_level_id, rule_version)
    )
  `.execute(db);
  await sql`
    create unique index leaderboard_rules_one_active
      on leaderboard_rules (organization_id, exam_level_id) where status = 'ACTIVE'
  `.execute(db);

  await sql`
    create table leaderboard_snapshots (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete cascade,
      exam_level_id uuid not null references exam_levels (id) on delete cascade,
      level_code text not null,
      exam_cycle text not null check (exam_cycle ~ '^[0-9]{4}-[0-9]{2}$'),
      exam_id uuid references exams (id) on delete set null,
      exam_ids uuid[] not null default '{}',
      ranking_version integer not null check (ranking_version > 0),
      rule_version integer,
      rules jsonb not null,
      status text not null default 'CALCULATING'
        check (status in ('CALCULATING', 'COMPLETED', 'FAILED', 'PUBLISHED', 'SUPERSEDED')),
      processed_students integer not null default 0 check (processed_students >= 0),
      error_code text,
      error_message text,
      calculated_by uuid references users (id) on delete set null,
      started_at timestamptz not null default now(),
      completed_at timestamptz,
      published_at timestamptz,
      published_by uuid references users (id) on delete set null,
      superseded_at timestamptz,
      unique (organization_id, exam_level_id, exam_cycle, ranking_version)
    )
  `.execute(db);
  await sql`
    create unique index leaderboard_snapshots_one_published
      on leaderboard_snapshots (organization_id, exam_level_id, exam_cycle)
      where status = 'PUBLISHED'
  `.execute(db);
  await sql`
    create unique index leaderboard_snapshots_one_calculating
      on leaderboard_snapshots (organization_id, exam_level_id, exam_cycle)
      where status = 'CALCULATING'
  `.execute(db);
  await sql`
    create index leaderboard_snapshots_published
      on leaderboard_snapshots (organization_id, published_at desc) where status = 'PUBLISHED'
  `.execute(db);

  await sql`
    create table leaderboard_entries (
      id uuid primary key default gen_random_uuid(),
      snapshot_id uuid not null references leaderboard_snapshots (id) on delete cascade,
      student_id uuid not null references users (id) on delete cascade,
      result_id uuid not null,
      exam_id uuid not null,
      school_id uuid,
      category_id uuid,
      region text,
      overall_rank integer not null check (overall_rank > 0),
      school_rank integer,
      category_rank integer,
      region_rank integer,
      score numeric(8, 2) not null,
      percentage numeric(5, 2) not null,
      percentile numeric(5, 2) not null,
      time_taken_seconds integer,
      submission_time timestamptz,
      unique (snapshot_id, student_id),
      unique (snapshot_id, overall_rank)
    )
  `.execute(db);
  // (snapshot_id, overall_rank) and (snapshot_id, student_id) are covered by the unique keys.
  await sql`
    create index leaderboard_entries_school
      on leaderboard_entries (snapshot_id, school_id, school_rank)
  `.execute(db);
  await sql`
    create index leaderboard_entries_category
      on leaderboard_entries (snapshot_id, category_id, category_rank)
  `.execute(db);
  await sql`
    create index leaderboard_entries_region
      on leaderboard_entries (snapshot_id, region, region_rank)
  `.execute(db);

  await sql`
    create function leaderboard_entries_immutable() returns trigger language plpgsql as $$
    begin
      raise exception 'leaderboard entries are immutable';
    end;
    $$
  `.execute(db);
  await sql`
    create trigger leaderboard_entries_no_update before update on leaderboard_entries
      for each row execute function leaderboard_entries_immutable()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists leaderboard_entries`.execute(db);
  await sql`drop function if exists leaderboard_entries_immutable()`.execute(db);
  await sql`drop table if exists leaderboard_snapshots`.execute(db);
  await sql`drop table if exists leaderboard_rules`.execute(db);
}
