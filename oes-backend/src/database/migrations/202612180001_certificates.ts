import { type Kysely, sql } from 'kysely';

/**
 * Scorecards and certificates (docs/certificates-api.md):
 * - `certificate_templates`: versioned templates. A version that issued a certificate is never
 *   changed again: editing it creates the next version of the same family (`family_id`). At most
 *   one ACTIVE latest version per organization, certificate type and level.
 * - `certificates`: one row per issued document. `(student, exam, type, result_version, revision)`
 *   is unique, so a retried issue never creates a second certificate; a regeneration is the next
 *   revision and supersedes the previous one. Revoked and superseded rows are kept for audit.
 * - `certificate_generation_jobs`: the PDF rendering queue (retries with backoff, then DEAD).
 * - `certificate_events`: the append-only history of each certificate.
 * - `certificate_result_checks`: which published evaluations the eligibility sweep has handled.
 * - `scorecards`: one official scorecard per attempt and result version.
 * - Permissions `certificates:read`, `certificates:manage`, `certificate-templates:manage`
 *   (Organization and Portal Admin), mirrored in `src/modules/auth/permission-matrix.ts`.
 * - Default ACTIVE templates (version 1) for every existing organization.
 */
const PERMISSIONS = [
  ['certificates:read', 'View issued certificates, their history and templates'],
  ['certificates:manage', 'Regenerate and revoke certificates; retry failed generation'],
  [
    'certificate-templates:manage',
    'Create, version, activate and deactivate certificate templates',
  ],
] as const;
const ROLES = ['ORGANIZATION_ADMIN', 'PORTAL_ADMIN'] as const;

const TYPES = [
  'PARTICIPATION',
  'LEVEL_1_QUALIFIED',
  'LEVEL_2_QUALIFIED',
  'LEVEL_3_WINNER',
  'LEVEL_3_MERIT',
] as const;

const DEFAULT_TEMPLATES: readonly {
  name: string;
  type: (typeof TYPES)[number];
  level: string;
  title: string;
  text: string;
  showRank: boolean;
}[] = [
  ...['LEVEL_1', 'LEVEL_2', 'LEVEL_3'].map((level) => ({
    name: `Participation certificate (${level.replace('_', ' ')})`,
    type: 'PARTICIPATION' as const,
    level,
    title: 'Certificate of Participation',
    text: 'has participated in {{examName}}, {{levelName}}.',
    showRank: false,
  })),
  {
    name: 'Level 1 qualification certificate',
    type: 'LEVEL_1_QUALIFIED',
    level: 'LEVEL_1',
    title: 'Certificate of Qualification',
    text: 'has qualified in {{examName}}, {{levelName}}, and advances to the next level.',
    showRank: false,
  },
  {
    name: 'Level 2 qualification certificate',
    type: 'LEVEL_2_QUALIFIED',
    level: 'LEVEL_2',
    title: 'Certificate of Qualification',
    text: 'has qualified in {{examName}}, {{levelName}}, and advances to the final level.',
    showRank: false,
  },
  {
    name: 'Level 3 winner certificate',
    type: 'LEVEL_3_WINNER',
    level: 'LEVEL_3',
    title: 'Certificate of Excellence',
    text: 'is a winner of {{examName}}, {{levelName}}.',
    showRank: true,
  },
  {
    name: 'Level 3 merit certificate',
    type: 'LEVEL_3_MERIT',
    level: 'LEVEL_3',
    title: 'Certificate of Merit',
    text: 'has achieved merit in {{examName}}, {{levelName}}.',
    showRank: true,
  },
];

export async function up(db: Kysely<unknown>): Promise<void> {
  const types = sql.join(TYPES.map((type) => sql.lit(type)));

  await sql`
    create table certificate_templates (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete cascade,
      family_id uuid not null,
      version integer not null check (version > 0),
      is_latest boolean not null default true,
      name text not null check (char_length(name) between 1 and 120),
      certificate_type text not null check (certificate_type in (${types})),
      exam_level text not null check (exam_level ~ '^[A-Z0-9_]{1,40}$'),
      configuration jsonb not null,
      status text not null default 'ACTIVE' check (status in ('ACTIVE', 'INACTIVE')),
      created_by uuid references users (id) on delete set null,
      updated_by uuid references users (id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (family_id, version)
    )
  `.execute(db);
  await sql`
    create unique index certificate_templates_one_active
      on certificate_templates (organization_id, certificate_type, exam_level)
      where status = 'ACTIVE' and is_latest
  `.execute(db);
  await sql`
    create unique index certificate_templates_one_latest on certificate_templates (family_id)
      where is_latest
  `.execute(db);

  await sql`
    create table certificates (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete cascade,
      certificate_number text not null unique,
      student_id uuid not null references users (id) on delete cascade,
      exam_id uuid not null references exams (id) on delete cascade,
      attempt_id uuid not null references exam_attempts (id) on delete cascade,
      evaluation_id uuid not null references exam_evaluations (id) on delete cascade,
      result_version integer not null,
      revision integer not null default 1 check (revision > 0),
      certificate_type text not null check (certificate_type in (${types})),
      exam_level text not null,
      exam_cycle text,
      template_id uuid references certificate_templates (id) on delete restrict,
      template_version integer,
      status text not null default 'GENERATING'
        check (status in ('GENERATING', 'ISSUED', 'REVOKED', 'SUPERSEDED')),
      snapshot jsonb not null,
      storage_key text,
      content_sha256 text,
      issued_at timestamptz,
      revoked_at timestamptz,
      revoked_by uuid references users (id) on delete set null,
      revocation_reason text,
      supersedes_id uuid references certificates (id) on delete set null,
      superseded_by_id uuid references certificates (id) on delete set null,
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (student_id, exam_id, certificate_type, result_version, revision)
    )
  `.execute(db);
  await sql`
    create index certificates_org_listing on certificates (organization_id, created_at desc)
  `.execute(db);
  await sql`create index certificates_student on certificates (student_id, created_at desc)`.execute(
    db,
  );

  await sql`
    create table certificate_generation_jobs (
      id uuid primary key default gen_random_uuid(),
      certificate_id uuid not null unique references certificates (id) on delete cascade,
      status text not null default 'QUEUED'
        check (status in ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD')),
      attempt_count integer not null default 0,
      max_attempts integer not null default 3,
      error_message text,
      next_run_at timestamptz not null default now(),
      locked_at timestamptz,
      started_at timestamptz,
      completed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`
    create index certificate_generation_jobs_due on certificate_generation_jobs (next_run_at)
      where status in ('QUEUED', 'FAILED')
  `.execute(db);

  await sql`
    create table certificate_events (
      id uuid primary key default gen_random_uuid(),
      certificate_id uuid not null references certificates (id) on delete cascade,
      event text not null,
      actor_id uuid references users (id) on delete set null,
      reason text,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`
    create index certificate_events_certificate on certificate_events (certificate_id, created_at)
  `.execute(db);

  await sql`
    create table certificate_result_checks (
      evaluation_id uuid primary key references exam_evaluations (id) on delete cascade,
      certificates_created integer not null default 0,
      checked_at timestamptz not null default now()
    )
  `.execute(db);

  await sql`
    create table scorecards (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations (id) on delete cascade,
      attempt_id uuid not null references exam_attempts (id) on delete cascade,
      student_id uuid not null references users (id) on delete cascade,
      evaluation_id uuid not null references exam_evaluations (id) on delete cascade,
      result_version integer not null,
      scorecard_number text not null unique,
      storage_key text,
      generated_at timestamptz,
      created_at timestamptz not null default now(),
      unique (attempt_id, result_version)
    )
  `.execute(db);

  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`insert into permissions (code, description) values ${rows}`.execute(db);
  const grants = sql.join(
    PERMISSIONS.flatMap(([code]) => ROLES.map((role) => sql`(${role}, ${code})`)),
  );
  await sql`insert into role_permissions (role_code, permission_code) values ${grants}`.execute(db);

  for (const template of DEFAULT_TEMPLATES) {
    const configuration = JSON.stringify({
      title: template.title,
      achievementText: template.text,
      rankText: template.showRank ? 'Overall rank {{rank}}' : '',
      showRank: template.showRank,
      showSchool: true,
      showQrCode: true,
      signatories: [{ name: 'Controller of Examinations', designation: 'Examination Board' }],
      footerText: 'Verify this certificate by scanning the QR code or at the verification page.',
      orientation: 'LANDSCAPE',
      accentColor: '#1F3A8A',
    });
    await sql`
      insert into certificate_templates
        (organization_id, family_id, version, name, certificate_type, exam_level, configuration)
      select o.id, gen_random_uuid(), 1, ${template.name}, ${template.type}, ${template.level},
             ${configuration}::jsonb
      from organizations o
    `.execute(db);
  }
  // A family is identified by its first version's id.
  await sql`update certificate_templates set family_id = id`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await sql`drop table scorecards`.execute(db);
  await sql`drop table certificate_result_checks`.execute(db);
  await sql`drop table certificate_events`.execute(db);
  await sql`drop table certificate_generation_jobs`.execute(db);
  await sql`drop table certificates`.execute(db);
  await sql`drop table certificate_templates`.execute(db);
}
