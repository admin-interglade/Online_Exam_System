import { type Kysely, sql } from 'kysely';

/**
 * Engagement campaigns and reminders for students who have not qualified
 * (docs/engagement-campaigns-api.md). Written to be safe to run twice (`if not exists`,
 * `on conflict do nothing`).
 *
 * - `engagement_campaigns`: what to send, to whom, when, with its cooldown and caps. The
 *   `last_material_cursor` remembers how far new study materials were announced.
 * - `engagement_campaign_runs`: one row per sweep (or manual trigger) of a campaign. At most one
 *   RUNNING run per campaign.
 * - `engagement_notifications`: one row per message and channel. The unique `idempotency_key` makes
 *   a repeated sweep harmless. The underlying queues (email, SMS, in-app) do the sending; the sweep
 *   copies their status into this row.
 * - `engagement_events`: student activity (client-reported or server-recorded), small and without
 *   personal data. Deduplicated per student, type, subject and minute.
 * - `engagement_metrics_daily`: the summary table the metrics endpoint reads, refreshed by the sweep.
 * - `engagement_student_activity`: a read-only view over study activity (material access logs,
 *   downloads, improvement plan activity, practice attempts) for the "no recent activity" triggers.
 * - `notification_preferences.in_app_engagement`: the student's in-app switch for optional messages.
 * - Permissions `engagement-campaigns:read|manage`, `engagement-metrics:read`, `engagement:use`,
 *   mirrored in `src/modules/auth/permission-matrix.ts`.
 * - Default email templates (active) and SMS templates (draft: an SMS needs a DLT template id before
 *   it can be activated) for the five engagement events.
 */
const PERMISSIONS = [
  [
    'engagement-campaigns:read',
    'View engagement campaigns and their runs',
    ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN'],
  ],
  [
    'engagement-campaigns:manage',
    'Create, change, pause and resume engagement campaigns',
    ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN'],
  ],
  [
    'engagement-metrics:read',
    'View engagement campaign metrics',
    ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN'],
  ],
  [
    'engagement:use',
    'Use engagement notifications, communication preferences and reminders',
    ['STUDENT'],
  ],
] as const;

interface TemplateSeed {
  readonly event: string;
  readonly name: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly sms: string;
}

const TEMPLATES: readonly TemplateSeed[] = [
  {
    event: 'ENGAGEMENT_NEW_MATERIAL',
    name: 'Engagement: new study material',
    subject: 'New study material: {{materialTitle}}',
    text: `Hello {{studentName}},

New study material is available for you: {{materialTitle}}.

Open it here: {{actionUrl}}`,
    html: `<p>Hello {{studentName}},</p>
<p>New study material is available for you: <strong>{{materialTitle}}</strong>.</p>
<p><a href="{{actionUrl}}">Open it in your student portal</a></p>`,
    sms: 'Hello {{studentName}}, new study material is available: {{materialTitle}}. {{actionUrl}}',
  },
  {
    event: 'ENGAGEMENT_PRACTICE_REMINDER',
    name: 'Engagement: practice reminder',
    subject: 'Time for a little practice',
    text: `Hello {{studentName}},

A little practice every day makes a big difference. Your improvement plan is ready when you are.

Continue here: {{actionUrl}}`,
    html: `<p>Hello {{studentName}},</p>
<p>A little practice every day makes a big difference. Your improvement plan is ready when you are.</p>
<p><a href="{{actionUrl}}">Continue in your student portal</a></p>`,
    sms: 'Hello {{studentName}}, a little practice every day helps. Continue: {{actionUrl}}',
  },
  {
    event: 'ENGAGEMENT_NO_ACTIVITY',
    name: 'Engagement: no recent activity',
    subject: 'We miss you, {{studentName}}',
    text: `Hello {{studentName}},

It has been a while since your last study session. Pick up where you left off.

Open your study materials: {{actionUrl}}`,
    html: `<p>Hello {{studentName}},</p>
<p>It has been a while since your last study session. Pick up where you left off.</p>
<p><a href="{{actionUrl}}">Open your study materials</a></p>`,
    sms: 'Hello {{studentName}}, pick up your studies where you left off: {{actionUrl}}',
  },
  {
    event: 'ENGAGEMENT_REATTEMPT_UPCOMING',
    name: 'Engagement: re-attempt coming up',
    subject: '{{daysToExam}} days to go: {{examName}}',
    text: `Hello {{studentName}},

Your next chance is close. {{examName}} is on {{examDate}}, {{daysToExam}} days away.

Check your re-attempt options: {{actionUrl}}`,
    html: `<p>Hello {{studentName}},</p>
<p>Your next chance is close. <strong>{{examName}}</strong> is on {{examDate}}, {{daysToExam}} days away.</p>
<p><a href="{{actionUrl}}">Check your re-attempt options</a></p>`,
    sms: 'Hello {{studentName}}, {{examName}} is on {{examDate}} ({{daysToExam}} days). {{actionUrl}}',
  },
  {
    event: 'ENGAGEMENT_REATTEMPT_REGISTRATION_OPEN',
    name: 'Engagement: re-attempt registration open',
    subject: 'Registration is open: {{examName}}',
    text: `Hello {{studentName}},

Registration is now open for your Level 1 re-attempt: {{examName}}.

Register here: {{actionUrl}}`,
    html: `<p>Hello {{studentName}},</p>
<p>Registration is now open for your Level 1 re-attempt: <strong>{{examName}}</strong>.</p>
<p><a href="{{actionUrl}}">Register in your student portal</a></p>`,
    sms: 'Hello {{studentName}}, registration is open for {{examName}}. {{actionUrl}}',
  },
];

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- campaigns ---------------------------------------------------------------------------------
  await sql`
    create table if not exists engagement_campaigns (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      name varchar(120) not null,
      description varchar(500) not null default '',
      target jsonb not null,
      trigger_type text not null,
      trigger_config jsonb not null default '{}'::jsonb,
      channels text[] not null,
      template_event varchar(60) not null,
      in_app jsonb,
      cadence_frequency text not null default 'WEEKLY',
      cadence_max_messages integer not null default 3,
      cooldown_hours integer not null default 72,
      max_messages_per_student_per_period integer not null default 4,
      attribution_days integer not null default 14,
      start_date date not null,
      end_date date not null,
      status text not null default 'DRAFT',
      version integer not null default 1,
      last_material_cursor timestamptz,
      created_by uuid references users (id) on delete set null,
      updated_by uuid references users (id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ck_engagement_campaigns_name check (btrim(name) <> ''),
      constraint ck_engagement_campaigns_trigger check (trigger_type in
        ('NEW_MATERIAL', 'PRACTICE_REMINDER', 'UPCOMING_REATTEMPT', 'NO_ACTIVITY',
         'REATTEMPT_REGISTRATION_OPEN')),
      constraint ck_engagement_campaigns_channels check (
        cardinality(channels) between 1 and 3 and channels <@ array['EMAIL', 'SMS', 'IN_APP']),
      constraint ck_engagement_campaigns_frequency
        check (cadence_frequency in ('DAILY', 'WEEKLY', 'MONTHLY')),
      constraint ck_engagement_campaigns_cadence check (cadence_max_messages between 1 and 20),
      constraint ck_engagement_campaigns_cooldown check (cooldown_hours >= 1),
      constraint ck_engagement_campaigns_cap check (max_messages_per_student_per_period >= 1),
      constraint ck_engagement_campaigns_attribution check (attribution_days between 1 and 60),
      constraint ck_engagement_campaigns_dates check (end_date >= start_date),
      constraint ck_engagement_campaigns_status
        check (status in ('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED')),
      constraint ck_engagement_campaigns_version check (version >= 1)
    )
  `.execute(db);
  await sql`
    create unique index if not exists uq_engagement_campaigns_name
      on engagement_campaigns (organization_id, lower(name))
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_campaigns_status
      on engagement_campaigns (status, organization_id)
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_campaigns_organization
      on engagement_campaigns (organization_id, created_at desc)
  `.execute(db);

  // --- runs --------------------------------------------------------------------------------------
  await sql`
    create table if not exists engagement_campaign_runs (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      campaign_id uuid not null references engagement_campaigns (id) on delete cascade,
      kind text not null default 'SCHEDULED',
      run_at timestamptz not null default now(),
      finished_at timestamptz,
      target_count integer not null default 0,
      queued_count integer not null default 0,
      skipped_count integer not null default 0,
      failed_count integer not null default 0,
      status text not null default 'RUNNING',
      error varchar(200),
      constraint ck_engagement_campaign_runs_kind check (kind in ('SCHEDULED', 'MANUAL')),
      constraint ck_engagement_campaign_runs_status
        check (status in ('RUNNING', 'COMPLETED', 'FAILED'))
    )
  `.execute(db);
  await sql`
    create unique index if not exists uq_engagement_campaign_runs_running
      on engagement_campaign_runs (campaign_id) where status = 'RUNNING'
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_campaign_runs_campaign
      on engagement_campaign_runs (campaign_id, run_at desc)
  `.execute(db);

  // --- notifications -----------------------------------------------------------------------------
  await sql`
    create table if not exists engagement_notifications (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      campaign_id uuid not null references engagement_campaigns (id) on delete cascade,
      run_id uuid references engagement_campaign_runs (id) on delete set null,
      student_id uuid not null references student_profiles (user_id) on delete restrict,
      channel text not null,
      template_event varchar(60) not null,
      status text not null default 'QUEUED',
      subject_key varchar(200) not null,
      message_key varchar(250) not null,
      material_id uuid references study_materials (id) on delete set null,
      exam_id uuid references exams (id) on delete set null,
      idempotency_key varchar(300) not null,
      provider_ref_type text,
      provider_ref_id uuid,
      provider_message_id varchar(200),
      queued_at timestamptz not null default now(),
      sent_at timestamptz,
      delivered_at timestamptz,
      opened_at timestamptz,
      clicked_at timestamptz,
      failure_reason varchar(60),
      status_synced_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_engagement_notifications_idempotency unique (idempotency_key),
      constraint ck_engagement_notifications_channel check (channel in ('EMAIL', 'SMS', 'IN_APP')),
      constraint ck_engagement_notifications_status check (status in
        ('QUEUED', 'PROCESSING', 'SENT', 'DELIVERED', 'OPENED', 'CLICKED', 'FAILED', 'CANCELLED')),
      constraint ck_engagement_notifications_ref
        check (provider_ref_type is null or provider_ref_type in ('EMAIL', 'MESSAGE', 'IN_APP'))
    )
  `.execute(db);
  // Cooldown lookup: the last message of a campaign to a student.
  await sql`
    create index if not exists ix_engagement_notifications_cooldown
      on engagement_notifications (campaign_id, student_id, queued_at desc)
  `.execute(db);
  // Period cap: a student's messages across every campaign.
  await sql`
    create index if not exists ix_engagement_notifications_student
      on engagement_notifications (organization_id, student_id, queued_at desc)
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_notifications_metrics
      on engagement_notifications (organization_id, queued_at)
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_notifications_sync
      on engagement_notifications (status_synced_at nulls first)
      where status in ('QUEUED', 'PROCESSING', 'SENT', 'DELIVERED', 'OPENED')
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_notifications_ref
      on engagement_notifications (provider_ref_type, provider_ref_id)
      where provider_ref_id is not null
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_notifications_run
      on engagement_notifications (run_id) where run_id is not null
  `.execute(db);

  // --- events ------------------------------------------------------------------------------------
  await sql`
    create table if not exists engagement_events (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete restrict,
      student_id uuid not null references student_profiles (user_id) on delete restrict,
      campaign_id uuid references engagement_campaigns (id) on delete set null,
      notification_id uuid references engagement_notifications (id) on delete set null,
      event_type text not null,
      material_id uuid references study_materials (id) on delete set null,
      practice_test_id uuid,
      exam_id uuid references exams (id) on delete set null,
      source text not null default 'CLIENT',
      metadata jsonb not null default '{}'::jsonb,
      subject_key varchar(120) not null default '',
      minute_bucket timestamptz not null default date_trunc('minute', now()),
      created_at timestamptz not null default now(),
      constraint ck_engagement_events_type check (event_type in
        ('NOTIFICATION_DISPLAYED', 'NOTIFICATION_OPENED', 'MATERIAL_VIEWED', 'MATERIAL_DOWNLOADED',
         'PRACTICE_STARTED', 'PRACTICE_COMPLETED', 'REREGISTRATION_STARTED',
         'REREGISTRATION_COMPLETED')),
      constraint ck_engagement_events_source check (source in ('CLIENT', 'SERVER')),
      constraint uq_engagement_events_dedupe
        unique (student_id, event_type, subject_key, minute_bucket)
    )
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_events_organization
      on engagement_events (organization_id, created_at desc)
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_events_campaign
      on engagement_events (campaign_id, created_at desc) where campaign_id is not null
  `.execute(db);

  // --- metrics summary ---------------------------------------------------------------------------
  await sql`
    create table if not exists engagement_metrics_daily (
      organization_id uuid not null references organizations (id) on delete restrict,
      day date not null,
      campaign_id uuid not null references engagement_campaigns (id) on delete cascade,
      channel text not null,
      audience integer not null default 0,
      queued integer not null default 0,
      sent integer not null default 0,
      delivered integer not null default 0,
      opened integer not null default 0,
      clicked integer not null default 0,
      failed integer not null default 0,
      material_views integer not null default 0,
      practice_starts integer not null default 0,
      practice_completions integer not null default 0,
      reregistration_started integer not null default 0,
      reregistration_completed integer not null default 0,
      refreshed_at timestamptz not null default now(),
      primary key (organization_id, day, campaign_id, channel),
      constraint ck_engagement_metrics_daily_channel check (channel in ('EMAIL', 'SMS', 'IN_APP'))
    )
  `.execute(db);
  await sql`
    create index if not exists ix_engagement_metrics_daily_campaign
      on engagement_metrics_daily (campaign_id, day)
  `.execute(db);

  // --- study activity (read-only) ----------------------------------------------------------------
  await sql`
    create or replace view engagement_student_activity as
      select student_id, created_at as activity_at, 'MATERIAL_ACCESS'::text as source
      from study_material_access_logs where action in ('VIEW', 'DOWNLOAD')
      union all
      select student_id, downloaded_at, 'MATERIAL_DOWNLOAD'::text
      from study_material_downloads where status = 'ISSUED'
      union all
      select student_id, updated_at, 'IMPROVEMENT_PLAN'::text
      from student_material_activity
      union all
      select student_id, started_at, 'PRACTICE'::text
      from practice_attempts where student_id is not null
  `.execute(db);

  // --- preferences -------------------------------------------------------------------------------
  await sql`
    alter table notification_preferences
      add column if not exists in_app_engagement boolean not null default true
  `.execute(db);

  // --- permissions -------------------------------------------------------------------------------
  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`
    insert into permissions (code, description) values ${rows} on conflict (code) do nothing
  `.execute(db);
  const grants = sql.join(
    PERMISSIONS.flatMap(([code, , roles]) => roles.map((role) => sql`(${role}, ${code})`)),
  );
  await sql`
    insert into role_permissions (role_code, permission_code) values ${grants}
    on conflict do nothing
  `.execute(db);

  // --- default templates -------------------------------------------------------------------------
  for (const template of TEMPLATES) {
    await sql`
      insert into email_templates (organization_id, name, event_type, language)
      select o.id, ${template.name}, ${template.event}, 'en'
      from organizations o
      where not exists (
        select 1 from email_templates t
        where t.organization_id = o.id and t.event_type = ${template.event} and t.language = 'en')
    `.execute(db);
    await sql`
      insert into email_template_versions
        (template_id, version, subject, html_body, text_body, status, activated_at)
      select t.id, 1, ${template.subject}, ${template.html}, ${template.text}, 'ACTIVE', now()
      from email_templates t
      where t.event_type = ${template.event} and t.language = 'en'
        and not exists (select 1 from email_template_versions v where v.template_id = t.id)
    `.execute(db);
    // SMS templates start as drafts: activation needs the operator's DLT template id.
    await sql`
      insert into sms_templates (organization_id, name, event_type, language)
      select o.id, ${template.name}, ${template.event}, 'en'
      from organizations o
      where not exists (
        select 1 from sms_templates t
        where t.organization_id = o.id and t.event_type = ${template.event} and t.language = 'en')
    `.execute(db);
    await sql`
      insert into sms_template_versions (template_id, version, body, status)
      select t.id, 1, ${template.sms}, 'DRAFT'
      from sms_templates t
      where t.event_type = ${template.event} and t.language = 'en'
        and not exists (select 1 from sms_template_versions v where v.template_id = t.id)
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const events = sql.join(TEMPLATES.map((template) => sql`${template.event}`));
  await sql`delete from email_notifications where event_type in (${events})`.execute(db);
  await sql`delete from message_notifications where event_type in (${events})`.execute(db);
  await sql`
    delete from email_template_versions where template_id in (
      select id from email_templates where event_type in (${events}))
  `.execute(db);
  await sql`delete from email_templates where event_type in (${events})`.execute(db);
  await sql`
    delete from sms_template_versions where template_id in (
      select id from sms_templates where event_type in (${events}))
  `.execute(db);
  await sql`delete from sms_templates where event_type in (${events})`.execute(db);

  const codes = sql.join(PERMISSIONS.map(([code]) => sql`${code}`));
  await sql`delete from role_permissions where permission_code in (${codes})`.execute(db);
  await sql`delete from permissions where code in (${codes})`.execute(db);

  await sql`alter table notification_preferences drop column if exists in_app_engagement`.execute(
    db,
  );
  await sql`drop view if exists engagement_student_activity`.execute(db);
  await sql`drop table if exists engagement_metrics_daily`.execute(db);
  await sql`drop table if exists engagement_events`.execute(db);
  await sql`drop table if exists engagement_notifications`.execute(db);
  await sql`drop table if exists engagement_campaign_runs`.execute(db);
  await sql`drop table if exists engagement_campaigns`.execute(db);
}
