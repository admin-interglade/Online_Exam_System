import { type Kysely, sql } from 'kysely';

/**
 * Indexes for the Organization Admin dashboard (ADR 0015). Its organization-wide queries filter
 * student registrations and proctoring events by organization and a time range; the existing
 * indexes start with other columns (school, attempt), so those scans would read every row.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create index if not exists ix_student_profiles_organization_created_at
      on student_profiles (organization_id, created_at)
  `.execute(db);
  await sql`
    create index if not exists ix_proctoring_events_organization_occurred_at
      on proctoring_events (organization_id, occurred_at)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists ix_proctoring_events_organization_occurred_at`.execute(db);
  await sql`drop index if exists ix_student_profiles_organization_created_at`.execute(db);
}
