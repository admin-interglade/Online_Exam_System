import { type RawBuilder, sql } from 'kysely';

import type { SortField } from '../../common/http/pagination.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { TemplateStatus } from './sms-templates.rules.js';
import type { SMS_TEMPLATE_SORT_FIELDS } from './sms-templates.schemas.js';
import type { SmsTemplateRow, SmsTemplateVersionRow } from './sms-templates.tables.js';

/** A template with its latest version and the number of its active version. */
export interface SmsTemplateSummaryRow {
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
  body: string;
  dlt_template_id: string | null;
  latest_status: TemplateStatus;
  active_version: number | null;
  status: TemplateStatus;
}

export interface SmsVersionWithPeopleRow extends SmsTemplateVersionRow {
  created_by_name: string | null;
  updated_by_name: string | null;
}

/** What the queue needs to create an SMS from the active version. */
export interface ActiveSmsTemplateRow {
  template_id: string;
  template_name: string;
  language: string;
  version_id: string;
  version: number;
}

export interface SmsTemplateFilters {
  readonly q?: string | undefined;
  readonly eventType?: string | undefined;
  readonly language?: string | undefined;
  readonly status?: TemplateStatus | undefined;
}

type TemplateSort = SortField<(typeof SMS_TEMPLATE_SORT_FIELDS)[number]>;

/** Allowlisted sort expressions; nothing from the request reaches the SQL text. */
const SORT_COLUMNS: Readonly<Record<TemplateSort['field'], string>> = {
  templateName: 'lower(t.name)',
  eventType: 't.event_type',
  createdAt: 't.created_at',
  updatedAt: 'greatest(t.updated_at, lv.updated_at)',
};

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (character) => `\\${character}`);

const SUMMARY_FROM = sql`
  from sms_templates t
  join lateral (
    select v.id, v.version, v.body, v.dlt_template_id, v.status, v.updated_at
    from sms_template_versions v where v.template_id = t.id
    order by v.version desc limit 1
  ) lv on true
  left join lateral (
    select v.version from sms_template_versions v
    where v.template_id = t.id and v.status = 'ACTIVE' limit 1
  ) av on true
  left join users cu on cu.id = t.created_by
`;

const SUMMARY_COLUMNS = sql`
  t.id, t.name, t.event_type, t.language, t.created_at, t.created_by,
  greatest(t.updated_at, lv.updated_at) as updated_at,
  coalesce(cu.display_name, cu.email) as created_by_name,
  lv.id as version_id, lv.version, lv.body, lv.dlt_template_id, lv.status as latest_status,
  av.version as active_version,
  case when av.version is not null then 'ACTIVE' else lv.status end as status
`;

export interface SmsVersionValues {
  readonly body: string;
  readonly dltTemplateId: string | null;
  readonly dltApprovedText: string | null;
  readonly status: TemplateStatus;
  readonly userId: string;
}

/**
 * Data access of SMS templates. Every read of a template is scoped to the organization, so a
 * template of another organization looks missing.
 */
export class SmsTemplatesRepository {
  constructor(private readonly db: DbExecutor) {}

  private conditions(organizationId: string, filters: SmsTemplateFilters): RawBuilder<unknown> {
    const parts: RawBuilder<unknown>[] = [sql`t.organization_id = ${organizationId}`];
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      parts.push(
        sql`(t.name ilike ${pattern} or lv.body ilike ${pattern} or lv.dlt_template_id ilike ${pattern})`,
      );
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
    filters: SmsTemplateFilters,
    sort: readonly TemplateSort[],
    page: { limit: number; offset: number },
  ): Promise<{ rows: SmsTemplateSummaryRow[]; total: number }> {
    const where = this.conditions(organizationId, filters);
    const order = sql.join([
      ...sort.map((item) =>
        sql.raw(`${SORT_COLUMNS[item.field]} ${item.direction === 'desc' ? 'desc' : 'asc'}`),
      ),
      sql`t.id`,
    ]);
    const [rows, count] = await Promise.all([
      sql<SmsTemplateSummaryRow>`
        select ${SUMMARY_COLUMNS} ${SUMMARY_FROM} where ${where}
        order by ${order} limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`
        select count(*) as total ${SUMMARY_FROM} where ${where}
      `.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  async findSummary(
    organizationId: string,
    id: string,
  ): Promise<SmsTemplateSummaryRow | undefined> {
    const { rows } = await sql<SmsTemplateSummaryRow>`
      select ${SUMMARY_COLUMNS} ${SUMMARY_FROM}
      where t.organization_id = ${organizationId} and t.id = ${id}
    `.execute(this.db);
    return rows[0];
  }

  /** Locks the template row, so two saves or status changes of one template run in turn. */
  lock(organizationId: string, id: string): Promise<SmsTemplateRow | undefined> {
    return this.db
      .selectFrom('sms_templates')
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
      .insertInto('sms_templates')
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
      .updateTable('sms_templates')
      .set({ name: values.name, updated_by: values.userId, updated_at: sql`now()` })
      .where('id', '=', id)
      .execute();
  }

  private versionsWithPeople() {
    return this.db
      .selectFrom('sms_template_versions as v')
      .leftJoin('users as cu', 'cu.id', 'v.created_by')
      .leftJoin('users as uu', 'uu.id', 'v.updated_by')
      .selectAll('v')
      .select([
        sql<string | null>`coalesce(cu.display_name, cu.email)`.as('created_by_name'),
        sql<string | null>`coalesce(uu.display_name, uu.email)`.as('updated_by_name'),
      ]);
  }

  latestVersion(templateId: string): Promise<SmsVersionWithPeopleRow | undefined> {
    return this.versionsWithPeople()
      .where('v.template_id', '=', templateId)
      .orderBy('v.version', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  version(templateId: string, version: number): Promise<SmsVersionWithPeopleRow | undefined> {
    return this.versionsWithPeople()
      .where('v.template_id', '=', templateId)
      .where('v.version', '=', version)
      .executeTakeFirst();
  }

  versions(templateId: string): Promise<SmsVersionWithPeopleRow[]> {
    return this.versionsWithPeople()
      .where('v.template_id', '=', templateId)
      .orderBy('v.version', 'desc')
      .execute();
  }

  async insertVersion(
    values: SmsVersionValues & { templateId: string; version: number },
  ): Promise<void> {
    await this.db
      .insertInto('sms_template_versions')
      .values({
        template_id: values.templateId,
        version: values.version,
        body: values.body,
        dlt_template_id: values.dltTemplateId,
        dlt_approved_text: values.dltApprovedText,
        status: values.status,
        created_by: values.userId,
        updated_by: values.userId,
      })
      .execute();
  }

  /** Changes a DRAFT version in place. Returns false when it is no longer a draft. */
  async updateDraft(versionId: string, values: SmsVersionValues): Promise<boolean> {
    const result = await this.db
      .updateTable('sms_template_versions')
      .set({
        body: values.body,
        dlt_template_id: values.dltTemplateId,
        dlt_approved_text: values.dltApprovedText,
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
      .updateTable('sms_template_versions')
      .set({ status: 'INACTIVE', deactivated_at: now, updated_by: userId })
      .where('template_id', '=', templateId)
      .where('status', '=', 'ACTIVE')
      .returning('version')
      .executeTakeFirst();
    return row?.version ?? null;
  }

  async activate(versionId: string, userId: string, now: Date): Promise<void> {
    await this.db
      .updateTable('sms_template_versions')
      .set({ status: 'ACTIVE', activated_at: now, deactivated_at: null, updated_by: userId })
      .where('id', '=', versionId)
      .execute();
  }

  /** The active version for an event and language: what a new SMS is created with. */
  async findActive(
    organizationId: string,
    eventType: string,
    language: string,
  ): Promise<ActiveSmsTemplateRow | undefined> {
    const { rows } = await sql<ActiveSmsTemplateRow>`
      select t.id as template_id, t.name as template_name, t.language,
        v.id as version_id, v.version
      from sms_templates t
      join sms_template_versions v on v.template_id = t.id and v.status = 'ACTIVE'
      where t.organization_id = ${organizationId} and t.event_type = ${eventType}
        and t.language = ${language}
    `.execute(this.db);
    return rows[0];
  }

  /** A version by id, whatever its status now: queued messages render from what they pinned. */
  versionById(versionId: string): Promise<SmsTemplateVersionRow | undefined> {
    return this.db
      .selectFrom('sms_template_versions')
      .selectAll()
      .where('id', '=', versionId)
      .executeTakeFirst();
  }
}
