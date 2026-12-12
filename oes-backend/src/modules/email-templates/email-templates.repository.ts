import { type RawBuilder, sql } from 'kysely';

import type { SortField } from '../../common/http/pagination.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { TemplateStatus } from './email-templates.rules.js';
import type { TEMPLATE_SORT_FIELDS } from './email-templates.schemas.js';
import type { EmailTemplateRow, EmailTemplateVersionRow } from './email-templates.tables.js';

/** A template with its latest version and the number of its active version. */
export interface TemplateSummaryRow {
  id: string;
  name: string;
  event_type: string;
  language: string;
  created_at: Date;
  updated_at: Date;
  created_by: string | null;
  created_by_name: string | null;
  version_id: string;
  version: number;
  subject: string;
  latest_status: TemplateStatus;
  active_version: number | null;
  status: TemplateStatus;
}

export interface VersionWithPeopleRow extends EmailTemplateVersionRow {
  created_by_name: string | null;
  updated_by_name: string | null;
}

/** What the queue needs to create an email from the active version. */
export interface ActiveTemplateRow {
  template_id: string;
  template_name: string;
  language: string;
  version_id: string;
  version: number;
  subject: string;
  html_body: string;
  text_body: string;
}

export interface TemplateFilters {
  readonly q?: string | undefined;
  readonly eventType?: string | undefined;
  readonly language?: string | undefined;
  readonly status?: TemplateStatus | undefined;
}

type TemplateSort = SortField<(typeof TEMPLATE_SORT_FIELDS)[number]>;

/** Allowlisted sort expressions; nothing from the request reaches the SQL text. */
const SORT_COLUMNS: Readonly<Record<TemplateSort['field'], string>> = {
  templateName: 'lower(t.name)',
  eventType: 't.event_type',
  createdAt: 't.created_at',
  updatedAt: 'greatest(t.updated_at, lv.updated_at)',
};

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (character) => `\\${character}`);

const SUMMARY_FROM = sql`
  from email_templates t
  join lateral (
    select v.id, v.version, v.subject, v.status, v.updated_at
    from email_template_versions v where v.template_id = t.id
    order by v.version desc limit 1
  ) lv on true
  left join lateral (
    select v.version from email_template_versions v
    where v.template_id = t.id and v.status = 'ACTIVE' limit 1
  ) av on true
  left join users cu on cu.id = t.created_by
`;

const SUMMARY_COLUMNS = sql`
  t.id, t.name, t.event_type, t.language, t.created_at, t.created_by,
  greatest(t.updated_at, lv.updated_at) as updated_at,
  coalesce(cu.display_name, cu.email) as created_by_name,
  lv.id as version_id, lv.version, lv.subject, lv.status as latest_status,
  av.version as active_version,
  case when av.version is not null then 'ACTIVE' else lv.status end as status
`;

/**
 * Data access of email templates. Every read of a template is scoped to the organization, so a
 * template of another organization looks missing.
 */
export class EmailTemplatesRepository {
  constructor(private readonly db: DbExecutor) {}

  private conditions(organizationId: string, filters: TemplateFilters): RawBuilder<unknown> {
    const parts: RawBuilder<unknown>[] = [sql`t.organization_id = ${organizationId}`];
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      parts.push(sql`(t.name ilike ${pattern} or lv.subject ilike ${pattern})`);
    }
    if (filters.eventType) parts.push(sql`t.event_type = ${filters.eventType}`);
    if (filters.language) parts.push(sql`t.language = ${filters.language}`);
    if (filters.status) {
      parts.push(
        sql`(case when av.version is not null then 'ACTIVE' else lv.status end) = ${filters.status}`,
      );
    }
    return sql.join(parts, sql` and `);
  }

  async list(
    organizationId: string,
    filters: TemplateFilters,
    sort: readonly TemplateSort[],
    page: { limit: number; offset: number },
  ): Promise<{ rows: TemplateSummaryRow[]; total: number }> {
    const where = this.conditions(organizationId, filters);
    const order = sql.join([
      ...sort.map((item) =>
        sql.raw(`${SORT_COLUMNS[item.field]} ${item.direction === 'desc' ? 'desc' : 'asc'}`),
      ),
      sql`t.id`,
    ]);
    const [rows, count] = await Promise.all([
      sql<TemplateSummaryRow>`
        select ${SUMMARY_COLUMNS} ${SUMMARY_FROM} where ${where}
        order by ${order} limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`
        select count(*) as total ${SUMMARY_FROM} where ${where}
      `.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  async findSummary(organizationId: string, id: string): Promise<TemplateSummaryRow | undefined> {
    const { rows } = await sql<TemplateSummaryRow>`
      select ${SUMMARY_COLUMNS} ${SUMMARY_FROM}
      where t.organization_id = ${organizationId} and t.id = ${id}
    `.execute(this.db);
    return rows[0];
  }

  /** Locks the template row, so two saves or status changes of one template run in turn. */
  lock(organizationId: string, id: string): Promise<EmailTemplateRow | undefined> {
    return this.db
      .selectFrom('email_templates')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  }

  async insertTemplate(values: {
    organizationId: string;
    name: string;
    eventType: string;
    language: string;
    userId: string;
  }): Promise<string> {
    const row = await this.db
      .insertInto('email_templates')
      .values({
        organization_id: values.organizationId,
        name: values.name,
        event_type: values.eventType,
        language: values.language,
        created_by: values.userId,
        updated_by: values.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async touchTemplate(id: string, values: { name: string; userId: string }): Promise<void> {
    await this.db
      .updateTable('email_templates')
      .set({ name: values.name, updated_by: values.userId, updated_at: sql`now()` })
      .where('id', '=', id)
      .execute();
  }

  private versionsWithPeople() {
    return this.db
      .selectFrom('email_template_versions as v')
      .leftJoin('users as cu', 'cu.id', 'v.created_by')
      .leftJoin('users as uu', 'uu.id', 'v.updated_by')
      .selectAll('v')
      .select([
        sql<string | null>`coalesce(cu.display_name, cu.email)`.as('created_by_name'),
        sql<string | null>`coalesce(uu.display_name, uu.email)`.as('updated_by_name'),
      ]);
  }

  latestVersion(templateId: string): Promise<VersionWithPeopleRow | undefined> {
    return this.versionsWithPeople()
      .where('v.template_id', '=', templateId)
      .orderBy('v.version', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  version(templateId: string, version: number): Promise<VersionWithPeopleRow | undefined> {
    return this.versionsWithPeople()
      .where('v.template_id', '=', templateId)
      .where('v.version', '=', version)
      .executeTakeFirst();
  }

  versions(templateId: string): Promise<VersionWithPeopleRow[]> {
    return this.versionsWithPeople()
      .where('v.template_id', '=', templateId)
      .orderBy('v.version', 'desc')
      .execute();
  }

  async insertVersion(values: {
    templateId: string;
    version: number;
    subject: string;
    htmlBody: string;
    textBody: string;
    status: TemplateStatus;
    userId: string;
  }): Promise<void> {
    await this.db
      .insertInto('email_template_versions')
      .values({
        template_id: values.templateId,
        version: values.version,
        subject: values.subject,
        html_body: values.htmlBody,
        text_body: values.textBody,
        status: values.status,
        created_by: values.userId,
        updated_by: values.userId,
      })
      .execute();
  }

  /** Changes a DRAFT version in place. Returns false when it is no longer a draft. */
  async updateDraft(
    versionId: string,
    values: {
      subject: string;
      htmlBody: string;
      textBody: string;
      status: TemplateStatus;
      userId: string;
    },
  ): Promise<boolean> {
    const result = await this.db
      .updateTable('email_template_versions')
      .set({
        subject: values.subject,
        html_body: values.htmlBody,
        text_body: values.textBody,
        status: values.status,
        updated_by: values.userId,
      })
      .where('id', '=', versionId)
      .where('status', '=', 'DRAFT')
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /** Makes the template's ACTIVE version INACTIVE. Returns its version number, if there was one. */
  async deactivateActive(templateId: string, userId: string, now: Date): Promise<number | null> {
    const row = await this.db
      .updateTable('email_template_versions')
      .set({ status: 'INACTIVE', deactivated_at: now, updated_by: userId })
      .where('template_id', '=', templateId)
      .where('status', '=', 'ACTIVE')
      .returning('version')
      .executeTakeFirst();
    return row?.version ?? null;
  }

  async activate(versionId: string, userId: string, now: Date): Promise<void> {
    await this.db
      .updateTable('email_template_versions')
      .set({ status: 'ACTIVE', activated_at: now, deactivated_at: null, updated_by: userId })
      .where('id', '=', versionId)
      .execute();
  }

  /** The active version for an event and language: what a new email is created with. */
  async findActive(
    organizationId: string,
    eventType: string,
    language: string,
  ): Promise<ActiveTemplateRow | undefined> {
    const { rows } = await sql<ActiveTemplateRow>`
      select t.id as template_id, t.name as template_name, t.language,
        v.id as version_id, v.version, v.subject, v.html_body, v.text_body
      from email_templates t
      join email_template_versions v on v.template_id = t.id and v.status = 'ACTIVE'
      where t.organization_id = ${organizationId} and t.event_type = ${eventType}
        and t.language = ${language}
    `.execute(this.db);
    return rows[0];
  }

  /** A version by id, whatever its status now: queued emails render from the version they pinned. */
  versionById(versionId: string): Promise<EmailTemplateVersionRow | undefined> {
    return this.db
      .selectFrom('email_template_versions')
      .selectAll()
      .where('id', '=', versionId)
      .executeTakeFirst();
  }
}
