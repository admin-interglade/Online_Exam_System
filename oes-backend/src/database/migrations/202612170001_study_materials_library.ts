import { type Kysely, sql } from 'kysely';

import { auditColumns, organizationColumn, withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Study material library (docs/study-materials-api.md). Extends `study_materials` (migration
 * 202612020011); the student dashboard and practice tests keep reading it.
 *
 * - `study_materials` gains the publication status (backfilled from `is_published`, which the
 *   service keeps in step), difficulty, section and topic, article content, file name and
 *   checksum, the download switch and the video provider. The type and source checks are
 *   recreated: a DRAFT may have no source, a PUBLISHED row needs exactly the source its type uses.
 * - `study_material_sections` and `study_material_topics`: the taxonomy. A topic belongs to one
 *   section, and a material's (section, topic) pair is a composite foreign key, so a topic from
 *   another section cannot be stored.
 * - `study_material_visibility` and `study_material_visibility_categories`: who may see a
 *   material. A material without a row is visible to all students.
 * - `study_material_access_logs` and `study_material_downloads`: what students opened and
 *   downloaded. Rows are never deleted with a material (materials are archived, not removed).
 *
 * `study-materials:read` and `:manage` already exist (migration 202612020007) and Portal Admins
 * hold them; the library routes use them with the PORTAL_ADMIN role. This migration adds
 * `study-materials:view` for students. Permissions are mirrored in
 * `src/modules/auth/permission-matrix.ts`.
 */
const PERMISSIONS = [
  ['study-materials:view', 'Browse, open and download published study materials', ['STUDENT']],
] as const;

const OLD_TYPES = sql`('PDF', 'DOCUMENT', 'VIDEO', 'IMAGE', 'LINK')`;
const NEW_TYPES = sql`('PDF', 'VIDEO', 'VIDEO_LINK', 'ARTICLE', 'WORKSHEET', 'DOCUMENT', 'IMAGE', 'LINK')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- taxonomy ---------------------------------------------------------------------------------
  await db.schema
    .createTable('study_material_sections')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('name', 'varchar(100)', (col) => col.notNull())
    .addColumn('sort_order', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(true))
    .$call(auditColumns)
    .addCheckConstraint('ck_study_material_sections_name', sql`btrim(name) <> ''`)
    .execute();
  await withUpdatedAtTrigger(db, 'study_material_sections');
  await sql`
    create unique index uq_study_material_sections_name
      on study_material_sections (organization_id, lower(name))
  `.execute(db);

  await db.schema
    .createTable('study_material_topics')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('section_id', 'uuid', (col) =>
      col.notNull().references('study_material_sections.id').onDelete('restrict'),
    )
    .addColumn('name', 'varchar(100)', (col) => col.notNull())
    .addColumn('sort_order', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('is_active', 'boolean', (col) => col.notNull().defaultTo(true))
    .$call(auditColumns)
    .addCheckConstraint('ck_study_material_topics_name', sql`btrim(name) <> ''`)
    // Target of the composite foreign key from study_materials (section_id, topic_id).
    .addUniqueConstraint('uq_study_material_topics_section_id', ['id', 'section_id'])
    .execute();
  await withUpdatedAtTrigger(db, 'study_material_topics');
  await sql`
    create unique index uq_study_material_topics_name
      on study_material_topics (section_id, lower(name))
  `.execute(db);

  // --- study_materials ----------------------------------------------------------------------------
  await sql`
    alter table study_materials
      add column status varchar(12) not null default 'DRAFT',
      add column difficulty varchar(10),
      add column section_id uuid references study_material_sections (id) on delete restrict,
      add column topic_id uuid,
      add column content text,
      add column file_name varchar(255),
      add column checksum_sha256 varchar(64),
      add column download_allowed boolean not null default true,
      add column video_provider varchar(30),
      add column video_reference varchar(100),
      add column published_by uuid references users (id) on delete set null,
      add column archived_at timestamptz
  `.execute(db);
  await sql`update study_materials set status = 'PUBLISHED' where is_published`.execute(db);
  // Older code (and tests) set only `is_published`. The trigger keeps `status` in step when a
  // write changes the flag and leaves the status alone, so `ck_study_materials_status_flag` holds.
  await sql`
    create function study_materials_sync_status() returns trigger
    language plpgsql as $$
    begin
      if tg_op = 'INSERT' then
        if new.is_published and new.status = 'DRAFT' then new.status := 'PUBLISHED'; end if;
      elsif new.is_published is distinct from old.is_published and new.status = old.status then
        if new.is_published then
          new.status := 'PUBLISHED';
        elsif old.status = 'PUBLISHED' then
          new.status := 'DRAFT';
        end if;
      end if;
      return new;
    end;
    $$
  `.execute(db);
  await sql`
    create trigger trg_study_materials_sync_status before insert or update on study_materials
    for each row execute function study_materials_sync_status()
  `.execute(db);

  await sql`alter table study_materials drop constraint ck_study_materials_type`.execute(db);
  await sql`alter table study_materials drop constraint ck_study_materials_source`.execute(db);
  await sql`
    alter table study_materials
      add constraint ck_study_materials_type check (material_type in ${NEW_TYPES}),
      add constraint ck_study_materials_status check (status in ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
      add constraint ck_study_materials_difficulty
        check (difficulty is null or difficulty in ('EASY', 'MEDIUM', 'HARD')),
      add constraint ck_study_materials_status_flag check (is_published = (status = 'PUBLISHED')),
      add constraint ck_study_materials_archived check (status <> 'ARCHIVED' or archived_at is not null),
      add constraint ck_study_materials_content_size
        check (content is null or char_length(content) <= 100000),
      add constraint ck_study_materials_topic_section check (topic_id is null or section_id is not null),
      add constraint fk_study_materials_topic
        foreign key (topic_id, section_id) references study_material_topics (id, section_id),
      add constraint ck_study_materials_source check (
        case
          when material_type in ('PDF', 'WORKSHEET', 'VIDEO', 'DOCUMENT', 'IMAGE') then
            external_url is null and content is null
            and (status <> 'PUBLISHED' or storage_key is not null)
          when material_type in ('VIDEO_LINK', 'LINK') then
            storage_key is null and content is null
            and (status <> 'PUBLISHED' or external_url is not null)
          else
            storage_key is null and external_url is null
            and (status <> 'PUBLISHED' or (content is not null and btrim(content) <> ''))
        end
      )
  `.execute(db);

  await sql`
    create index ix_study_materials_library
      on study_materials (organization_id, status, exam_level_id, category_id)
  `.execute(db);
  await sql`create index ix_study_materials_section_topic on study_materials (section_id, topic_id)`.execute(
    db,
  );
  await sql`create index ix_study_materials_type on study_materials (organization_id, material_type)`.execute(
    db,
  );
  await sql`create index ix_study_materials_title on study_materials (organization_id, lower(title))`.execute(
    db,
  );
  await sql`
    create index ix_study_materials_updated on study_materials (organization_id, updated_at desc)
  `.execute(db);

  // --- visibility ---------------------------------------------------------------------------------
  await db.schema
    .createTable('study_material_visibility')
    .addColumn('material_id', 'uuid', (col) =>
      col.primaryKey().references('study_materials.id').onDelete('cascade'),
    )
    .addColumn('visibility_type', 'varchar(24)', (col) => col.notNull().defaultTo('ALL_STUDENTS'))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_study_material_visibility_type',
      sql`visibility_type in ('ALL_STUDENTS', 'NON_QUALIFIED_STUDENTS', 'SPECIFIC_CATEGORIES')`,
    )
    .execute();
  await withUpdatedAtTrigger(db, 'study_material_visibility');
  await db.schema
    .createTable('study_material_visibility_categories')
    .addColumn('material_id', 'uuid', (col) =>
      col.notNull().references('study_materials.id').onDelete('cascade'),
    )
    .addColumn('category_id', 'uuid', (col) =>
      col.notNull().references('student_categories.id').onDelete('restrict'),
    )
    .addPrimaryKeyConstraint('pk_study_material_visibility_categories', [
      'material_id',
      'category_id',
    ])
    .execute();
  await sql`
    create index ix_study_material_visibility_categories_category
      on study_material_visibility_categories (category_id)
  `.execute(db);
  await sql`
    insert into study_material_visibility (material_id)
    select id from study_materials
  `.execute(db);

  // --- usage --------------------------------------------------------------------------------------
  await db.schema
    .createTable('study_material_access_logs')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('material_id', 'uuid', (col) =>
      col.notNull().references('study_materials.id').onDelete('restrict'),
    )
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('users.id').onDelete('cascade'),
    )
    .addColumn('action', 'varchar(20)', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'ck_study_material_access_logs_action',
      sql`action in ('VIEW', 'DOWNLOAD', 'DOWNLOAD_DENIED')`,
    )
    .execute();
  await db.schema
    .createIndex('ix_study_material_access_logs_material')
    .on('study_material_access_logs')
    .columns(['material_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('ix_study_material_access_logs_student')
    .on('study_material_access_logs')
    .columns(['student_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('study_material_downloads')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .$call(organizationColumn)
    .addColumn('material_id', 'uuid', (col) =>
      col.notNull().references('study_materials.id').onDelete('restrict'),
    )
    .addColumn('student_id', 'uuid', (col) =>
      col.notNull().references('users.id').onDelete('cascade'),
    )
    .addColumn('downloaded_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('status', 'varchar(10)', (col) => col.notNull())
    // SHA-256 of the network address with the cookie secret as pepper. Never the raw address.
    .addColumn('ip_hash', 'varchar(64)')
    .addColumn('user_agent', 'varchar(200)')
    .addCheckConstraint('ck_study_material_downloads_status', sql`status in ('ISSUED', 'DENIED')`)
    .execute();
  await db.schema
    .createIndex('ix_study_material_downloads_material')
    .on('study_material_downloads')
    .columns(['material_id', 'downloaded_at'])
    .execute();
  await db.schema
    .createIndex('ix_study_material_downloads_student')
    .on('study_material_downloads')
    .columns(['student_id', 'downloaded_at'])
    .execute();

  // --- permissions --------------------------------------------------------------------------------
  const rows = sql.join(PERMISSIONS.map(([code, description]) => sql`(${code}, ${description})`));
  await sql`insert into permissions (code, description) values ${rows}`.execute(db);
  const grants = sql.join(
    PERMISSIONS.flatMap(([code, , roles]) => roles.map((role) => sql`(${role}, ${code})`)),
  );
  await sql`insert into role_permissions (role_code, permission_code) values ${grants}`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    delete from permissions where code in (${sql.join(PERMISSIONS.map(([code]) => code))})
  `.execute(db);
  await sql`drop trigger if exists trg_study_materials_sync_status on study_materials`.execute(db);
  await sql`drop function if exists study_materials_sync_status()`.execute(db);
  await db.schema.dropTable('study_material_downloads').execute();
  await db.schema.dropTable('study_material_access_logs').execute();
  await db.schema.dropTable('study_material_visibility_categories').execute();
  await db.schema.dropTable('study_material_visibility').execute();

  // Rows the old checks cannot hold are removed: the new types, and any row without a source.
  await sql`
    delete from study_materials
    where material_type not in ${OLD_TYPES}
       or (material_type = 'LINK' and external_url is null)
       or (material_type <> 'LINK' and storage_key is null)
  `.execute(db);
  await sql`
    alter table study_materials
      drop constraint ck_study_materials_source,
      drop constraint ck_study_materials_type,
      drop constraint fk_study_materials_topic,
      drop constraint ck_study_materials_topic_section,
      drop constraint ck_study_materials_content_size,
      drop constraint ck_study_materials_archived,
      drop constraint ck_study_materials_status_flag,
      drop constraint ck_study_materials_difficulty,
      drop constraint ck_study_materials_status
  `.execute(db);
  await sql`drop index if exists ix_study_materials_library`.execute(db);
  await sql`drop index if exists ix_study_materials_section_topic`.execute(db);
  await sql`drop index if exists ix_study_materials_type`.execute(db);
  await sql`drop index if exists ix_study_materials_title`.execute(db);
  await sql`drop index if exists ix_study_materials_updated`.execute(db);
  await sql`
    alter table study_materials
      drop column archived_at,
      drop column published_by,
      drop column video_reference,
      drop column video_provider,
      drop column download_allowed,
      drop column checksum_sha256,
      drop column file_name,
      drop column content,
      drop column topic_id,
      drop column section_id,
      drop column difficulty,
      drop column status
  `.execute(db);
  await sql`
    alter table study_materials
      add constraint ck_study_materials_type check (material_type in ${OLD_TYPES}),
      add constraint ck_study_materials_source check (
        (material_type = 'LINK' and external_url is not null and storage_key is null)
        or (material_type <> 'LINK' and storage_key is not null and external_url is null)
      )
  `.execute(db);
  await db.schema.dropTable('study_material_topics').execute();
  await db.schema.dropTable('study_material_sections').execute();
}
