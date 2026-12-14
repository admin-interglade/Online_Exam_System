import { type Kysely, sql } from 'kysely';

import { withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Level 3, the in-person exam (docs/level3-api.md): shortlist from the finalized Level 2 results,
 * venues and slots, allocation of students to a slot, attendance confirmation and admit cards.
 *
 * - `level3_exam_config`: per Level 3 exam, the shortlist criteria (versioned), the attendance
 *   confirmation window and the publication stamps.
 * - `level3_shortlists`: one row per (exam, Level 2 candidate), unique per student.
 * - `level3_venues`, `level3_slots`: capacity is per venue and per slot; allocated counts are
 *   always counted, never stored.
 * - `level3_allocations`: one ACTIVE allocation per student and exam (partial unique index), roll
 *   numbers unique per exam; `level3_roll_sequences` hands out the numbers.
 * - `level3_allocation_history`, `level3_admit_cards`, `level3_admit_card_verifications`.
 * - Default active email templates for `LEVEL3_UPDATE` and `LEVEL3_SCHOOL_UPDATE`.
 */
const STUDENT_SUBJECT = '{{title}}';
const STUDENT_TEXT = `Hello {{studentName}},

{{message}}

Exam: {{examName}}

Sign in and open the Level 3 page of your student dashboard for the details.`;
const STUDENT_HTML = `<p>Hello {{studentName}},</p>
<p>{{message}}</p>
<p>Exam: <strong>{{examName}}</strong></p>
<p>Sign in and open the Level 3 page of your student dashboard for the details.</p>`;
const SCHOOL_SUBJECT = '{{title}}';
const SCHOOL_TEXT = `Hello,

{{message}}

School: {{schoolName}}
Exam: {{examName}}`;
const SCHOOL_HTML = `<p>Hello,</p>
<p>{{message}}</p>
<p>School: <strong>{{schoolName}}</strong><br>Exam: {{examName}}</p>`;

const EVENTS = [
  ['LEVEL3_UPDATE', 'Level 3 exam update (student)', STUDENT_SUBJECT, STUDENT_HTML, STUDENT_TEXT],
  [
    'LEVEL3_SCHOOL_UPDATE',
    'Level 3 exam update (school)',
    SCHOOL_SUBJECT,
    SCHOOL_HTML,
    SCHOOL_TEXT,
  ],
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table level3_exam_config (
      exam_id uuid primary key references exams(id) on delete restrict,
      organization_id uuid not null references organizations(id) on delete restrict,
      level2_exam_id uuid references exams(id) on delete restrict,
      criteria jsonb not null default '{}'::jsonb,
      criteria_version integer not null default 0,
      confirmation_opens_at timestamptz,
      confirmation_closes_at timestamptz,
      shortlist_published_at timestamptz,
      admit_cards_published_at timestamptz,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ck_level3_config_window
        check (confirmation_opens_at is null or confirmation_closes_at is null
               or confirmation_opens_at < confirmation_closes_at)
    )`.execute(db);
  await withUpdatedAtTrigger(db, 'level3_exam_config');

  await sql`
    create table level3_shortlists (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      student_id uuid not null references student_profiles(user_id) on delete restrict,
      school_id uuid references schools(id) on delete set null,
      source_level2_attempt_id uuid references exam_attempts(id) on delete set null,
      level2_score numeric(10, 2),
      level2_rank integer,
      level2_percentile numeric(6, 3),
      qualification_status text not null,
      shortlist_status text not null,
      criteria_version integer not null,
      notified_version integer,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_level3_shortlists_exam_student unique (exam_id, student_id),
      constraint ck_level3_shortlists_qualification
        check (qualification_status in ('QUALIFIED', 'NOT_QUALIFIED')),
      constraint ck_level3_shortlists_status
        check (shortlist_status in ('SHORTLISTED', 'NOT_SHORTLISTED'))
    )`.execute(db);
  await sql`create index ix_level3_shortlists_exam_status
            on level3_shortlists (exam_id, shortlist_status, level2_rank)`.execute(db);
  await sql`create index ix_level3_shortlists_school on level3_shortlists (exam_id, school_id)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'level3_shortlists');

  await sql`
    create table level3_venues (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      name varchar(200) not null,
      address varchar(500) not null,
      city varchar(100) not null,
      state varchar(100) not null,
      pincode varchar(10) not null,
      latitude numeric(9, 6),
      longitude numeric(9, 6),
      capacity integer not null,
      contact_person varchar(150),
      contact_number varchar(30),
      contact_email varchar(254),
      status text not null default 'ACTIVE',
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ck_level3_venues_capacity check (capacity > 0),
      constraint ck_level3_venues_status check (status in ('ACTIVE', 'INACTIVE'))
    )`.execute(db);
  await sql`create index ix_level3_venues_exam on level3_venues (exam_id, status)`.execute(db);
  await withUpdatedAtTrigger(db, 'level3_venues');

  await sql`
    create table level3_slots (
      id uuid primary key default gen_random_uuid(),
      venue_id uuid not null references level3_venues(id) on delete restrict,
      exam_date date not null,
      reporting_time time not null,
      start_time time not null,
      end_time time not null,
      capacity integer not null,
      status text not null default 'ACTIVE',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ck_level3_slots_times check (end_time > start_time and reporting_time <= start_time),
      constraint ck_level3_slots_capacity check (capacity > 0),
      constraint ck_level3_slots_status check (status in ('ACTIVE', 'INACTIVE'))
    )`.execute(db);
  await sql`create index ix_level3_slots_venue on level3_slots (venue_id, exam_date, start_time)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'level3_slots');

  await sql`
    create table level3_roll_sequences (
      exam_id uuid primary key references exams(id) on delete cascade,
      last_value integer not null default 0
    )`.execute(db);

  await sql`
    create table level3_allocations (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      student_id uuid not null references student_profiles(user_id) on delete restrict,
      shortlist_id uuid references level3_shortlists(id) on delete set null,
      school_id uuid references schools(id) on delete set null,
      venue_id uuid not null references level3_venues(id) on delete restrict,
      slot_id uuid not null references level3_slots(id) on delete restrict,
      roll_number varchar(30) not null,
      allocation_status text not null default 'ACTIVE',
      attendance_status text not null default 'PENDING',
      confirmed_at timestamptz,
      allocated_by uuid references users(id) on delete set null,
      allocated_via text not null default 'ADMIN',
      allocated_at timestamptz not null default now(),
      cancelled_at timestamptz,
      cancel_reason varchar(500),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_level3_allocations_roll unique (exam_id, roll_number),
      constraint ck_level3_allocations_status check (allocation_status in ('ACTIVE', 'CANCELLED')),
      constraint ck_level3_allocations_attendance check (attendance_status in ('PENDING', 'CONFIRMED')),
      constraint ck_level3_allocations_via check (allocated_via in ('ADMIN', 'AUTO'))
    )`.execute(db);
  // The guarantee: a student has at most one ACTIVE allocation per exam, even under concurrency.
  await sql`create unique index uq_level3_allocations_active_student
            on level3_allocations (exam_id, student_id) where allocation_status = 'ACTIVE'`.execute(
    db,
  );
  await sql`create index ix_level3_allocations_slot
            on level3_allocations (slot_id) where allocation_status = 'ACTIVE'`.execute(db);
  await sql`create index ix_level3_allocations_venue
            on level3_allocations (venue_id) where allocation_status = 'ACTIVE'`.execute(db);
  await sql`create index ix_level3_allocations_exam_school on level3_allocations (exam_id, school_id)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'level3_allocations');

  await sql`
    create table level3_allocation_history (
      id uuid primary key default gen_random_uuid(),
      allocation_id uuid not null references level3_allocations(id) on delete cascade,
      action text not null,
      previous_venue_id uuid references level3_venues(id) on delete set null,
      previous_slot_id uuid references level3_slots(id) on delete set null,
      new_venue_id uuid references level3_venues(id) on delete set null,
      new_slot_id uuid references level3_slots(id) on delete set null,
      reason varchar(500),
      changed_by uuid references users(id) on delete set null,
      changed_at timestamptz not null default now(),
      constraint ck_level3_history_action check (action in ('ALLOCATED', 'REALLOCATED', 'CANCELLED'))
    )`.execute(db);
  await sql`create index ix_level3_history_allocation
            on level3_allocation_history (allocation_id, changed_at)`.execute(db);

  await sql`
    create table level3_admit_cards (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete restrict,
      exam_id uuid not null references exams(id) on delete restrict,
      allocation_id uuid not null references level3_allocations(id) on delete restrict,
      admit_card_number varchar(60) not null unique,
      document_version integer not null default 1,
      pdf_storage_key varchar(300),
      status text not null default 'GENERATED',
      generated_at timestamptz not null default now(),
      published_at timestamptz,
      reissued_at timestamptz,
      superseded_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_level3_admit_cards_version unique (allocation_id, document_version),
      constraint ck_level3_admit_cards_status
        check (status in ('GENERATED', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED'))
    )`.execute(db);
  await sql`create index ix_level3_admit_cards_exam on level3_admit_cards (exam_id, status)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'level3_admit_cards');

  await sql`
    create table level3_admit_card_verifications (
      id uuid primary key default gen_random_uuid(),
      admit_card_id uuid references level3_admit_cards(id) on delete set null,
      result text not null,
      ip varchar(64),
      verified_at timestamptz not null default now()
    )`.execute(db);
  await sql`create index ix_level3_verifications_card
            on level3_admit_card_verifications (admit_card_id, verified_at)`.execute(db);

  for (const [eventType, name, subject, html, text] of EVENTS) {
    await sql`
      insert into email_templates (organization_id, name, event_type, language)
      select o.id, ${name}, ${eventType}, 'en'
      from organizations o
      where not exists (
        select 1 from email_templates t
        where t.organization_id = o.id and t.event_type = ${eventType} and t.language = 'en'
      )`.execute(db);
    await sql`
      insert into email_template_versions
        (template_id, version, subject, html_body, text_body, status, activated_at)
      select t.id, 1, ${subject}, ${html}, ${text}, 'ACTIVE', now()
      from email_templates t
      where t.event_type = ${eventType} and t.language = 'en'
        and not exists (select 1 from email_template_versions v where v.template_id = t.id)`.execute(
      db,
    );
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const [eventType] of EVENTS) {
    await sql`delete from email_notifications where event_type = ${eventType}`.execute(db);
    await sql`
      delete from email_template_versions where template_id in (
        select id from email_templates where event_type = ${eventType})`.execute(db);
    await sql`delete from email_templates where event_type = ${eventType}`.execute(db);
  }
  await sql`drop table level3_admit_card_verifications`.execute(db);
  await sql`drop table level3_admit_cards`.execute(db);
  await sql`drop table level3_allocation_history`.execute(db);
  await sql`drop table level3_allocations`.execute(db);
  await sql`drop table level3_roll_sequences`.execute(db);
  await sql`drop table level3_slots`.execute(db);
  await sql`drop table level3_venues`.execute(db);
  await sql`drop table level3_shortlists`.execute(db);
  await sql`drop table level3_exam_config`.execute(db);
}
