import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { Difficulty, TemplateType, VersionStatus } from './exam-templates.rules.js';
import type { TemplateSortField } from './exam-templates.schemas.js';
import type {
  ExamTemplateSectionRow,
  ExamTemplateVersionRow,
  NewExamTemplateSectionRow,
  NewExamTemplateVersionRow,
} from './exam-templates.tables.js';

export interface TemplateFilters {
  readonly q?: string | undefined;
  readonly categoryId?: string | undefined;
  readonly examLevelId?: string | undefined;
  readonly templateType?: TemplateType | undefined;
  readonly status?: VersionStatus | undefined;
}

export interface TemplateSort {
  readonly field: TemplateSortField;
  readonly direction: 'asc' | 'desc';
}

/** A template with its latest version, as the list shows it. */
export interface TemplateSummaryRow {
  id: string;
  latest_version: number;
  published_version: number | null;
  created_at: Date;
  updated_at: Date;
  version_id: string;
  status: VersionStatus;
  name: string;
  template_type: TemplateType;
  duration_minutes: number;
  category_id: string;
  category_name: string;
  category_is_active: boolean;
  exam_level_id: string;
  level_name: string;
  level_sequence: number;
  level_is_active: boolean;
}

/** One version with the names of its category and level. */
export type VersionDetailRow = ExamTemplateVersionRow & {
  category_name: string;
  category_is_active: boolean;
  level_name: string;
  level_sequence: number;
  level_is_active: boolean;
};

/** Only allowlisted identifiers reach `sql.raw`. A template changes whenever its latest version does. */
const SORT_COLUMNS: Readonly<Record<TemplateSortField, string>> = {
  name: 'lower(v.name)',
  createdAt: 't.created_at',
  updatedAt: 'greatest(t.updated_at, v.updated_at)',
};

const SUMMARY_COLUMNS = sql`
  t.id, t.latest_version, t.published_version, t.created_at,
  greatest(t.updated_at, v.updated_at) as updated_at,
  v.id as version_id, v.status, v.name, v.template_type, v.duration_minutes,
  v.category_id, c.name as category_name, c.is_active as category_is_active,
  v.exam_level_id, l.name as level_name, l.sequence as level_sequence,
  l.is_active as level_is_active
`;
const SUMMARY_FROM = sql`
  from exam_templates t
  inner join exam_template_versions v
    on v.template_id = t.id and v.version_number = t.latest_version
  inner join student_categories c on c.id = v.category_id
  inner join exam_levels l on l.id = v.exam_level_id
`;

/** Escapes `%`, `_` and `\` so search text is matched literally. */
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** Data access for exam templates. Every query is scoped to one organization. */
export class ExamTemplatesRepository {
  constructor(private readonly db: DbExecutor) {}

  private conditions(organizationId: string, filters: TemplateFilters) {
    const parts = [sql`t.organization_id = ${organizationId}`];
    if (filters.q !== undefined) parts.push(sql`v.name ilike ${likePattern(filters.q)}`);
    if (filters.categoryId !== undefined) parts.push(sql`v.category_id = ${filters.categoryId}`);
    if (filters.examLevelId !== undefined) {
      parts.push(sql`v.exam_level_id = ${filters.examLevelId}`);
    }
    if (filters.templateType !== undefined) {
      parts.push(sql`v.template_type = ${filters.templateType}`);
    }
    if (filters.status !== undefined) parts.push(sql`v.status = ${filters.status}`);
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

  /** PUBLISHED ACTUAL versions of one category and level, for the exam template picker. */
  usableVersions(organizationId: string, categoryId: string, examLevelId: string) {
    return this.db
      .selectFrom('exam_template_versions as v')
      .select((eb) => [
        'v.id',
        'v.template_id',
        'v.version_number',
        'v.name',
        'v.duration_minutes',
        'v.published_at',
        eb
          .selectFrom('exams')
          .select(eb.fn.countAll<string>().as('total'))
          .whereRef('exams.template_version_id', '=', 'v.id')
          .as('exam_count'),
      ])
      .where('v.organization_id', '=', organizationId)
      .where('v.category_id', '=', categoryId)
      .where('v.exam_level_id', '=', examLevelId)
      .where('v.status', '=', 'PUBLISHED')
      .where('v.template_type', '=', 'ACTUAL')
      .orderBy('v.name')
      .orderBy('v.version_number', 'desc')
      .execute();
  }

  /** Section and question counts of the given versions. */
  async sectionStats(
    versionIds: readonly string[],
  ): Promise<Map<string, { sectionCount: number; totalQuestions: number }>> {
    if (versionIds.length === 0) return new Map();
    const rows = await this.db
      .selectFrom('exam_template_sections')
      .select((eb) => [
        'version_id',
        eb.fn.countAll<string>().as('section_count'),
        eb.fn.sum<string>('question_count').as('total_questions'),
      ])
      .where('version_id', 'in', [...versionIds])
      .groupBy('version_id')
      .execute();
    return new Map(
      rows.map((row) => [
        row.version_id,
        { sectionCount: Number(row.section_count), totalQuestions: Number(row.total_questions) },
      ]),
    );
  }

  findTemplate(organizationId: string, id: string) {
    return this.db
      .selectFrom('exam_templates')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  /** Locks the template row, so two changes of one template run in turn. */
  lockTemplate(organizationId: string, id: string) {
    return this.db
      .selectFrom('exam_templates')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  }

  findVersion(templateId: string, versionNumber: number): Promise<VersionDetailRow | undefined> {
    return this.db
      .selectFrom('exam_template_versions as v')
      .innerJoin('student_categories as c', 'c.id', 'v.category_id')
      .innerJoin('exam_levels as l', 'l.id', 'v.exam_level_id')
      .selectAll('v')
      .select([
        'c.name as category_name',
        'c.is_active as category_is_active',
        'l.name as level_name',
        'l.sequence as level_sequence',
        'l.is_active as level_is_active',
      ])
      .where('v.template_id', '=', templateId)
      .where('v.version_number', '=', versionNumber)
      .executeTakeFirst();
  }

  /** Version history, newest first. */
  listVersions(templateId: string) {
    return this.db
      .selectFrom('exam_template_versions')
      .select((eb) => [
        'id',
        'version_number',
        'status',
        'published_at',
        'created_at',
        'updated_at',
        // Exams that follow this version (they keep it even after a newer one is published).
        eb
          .selectFrom('exams')
          .select(eb.fn.countAll<string>().as('total'))
          .whereRef('exams.template_version_id', '=', 'exam_template_versions.id')
          .as('exam_count'),
      ])
      .where('template_id', '=', templateId)
      .orderBy('version_number', 'desc')
      .execute();
  }

  sections(versionId: string): Promise<ExamTemplateSectionRow[]> {
    return this.db
      .selectFrom('exam_template_sections')
      .selectAll()
      .where('version_id', '=', versionId)
      .orderBy('position')
      .execute();
  }

  async insertTemplate(organizationId: string, userId: string): Promise<string> {
    const row = await this.db
      .insertInto('exam_templates')
      .values({
        organization_id: organizationId,
        published_version: null,
        created_by: userId,
        updated_by: userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async updateTemplate(
    id: string,
    values: { latest_version?: number; published_version?: number; updated_by: string },
  ): Promise<void> {
    await this.db.updateTable('exam_templates').set(values).where('id', '=', id).execute();
  }

  async insertVersion(values: NewExamTemplateVersionRow): Promise<string> {
    const row = await this.db
      .insertInto('exam_template_versions')
      .values(values)
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async updateVersion(
    id: string,
    values: Partial<Omit<NewExamTemplateVersionRow, 'id' | 'template_id' | 'organization_id'>>,
  ): Promise<void> {
    await this.db.updateTable('exam_template_versions').set(values).where('id', '=', id).execute();
  }

  /** Replaces every section of a DRAFT version. */
  async replaceSections(
    versionId: string,
    sections: readonly Omit<NewExamTemplateSectionRow, 'version_id'>[],
  ): Promise<void> {
    await this.db
      .deleteFrom('exam_template_sections')
      .where('version_id', '=', versionId)
      .execute();
    if (sections.length === 0) return;
    await this.db
      .insertInto('exam_template_sections')
      .values(sections.map((section) => ({ ...section, version_id: versionId })))
      .execute();
  }

  findCategory(organizationId: string, id: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  findLevel(organizationId: string, id: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'name', 'sequence', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  activeCategories(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('priority')
      .orderBy('name')
      .execute();
  }

  activeLevels(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'name', 'code', 'sequence'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('sequence')
      .execute();
  }

  /** Topics carried by questions a template could use (approved and active). */
  async questionTopics(organizationId: string): Promise<string[]> {
    const { rows } = await sql<{ topic: string }>`
      select min(btrim(topic)) as topic
      from questions
      where organization_id = ${organizationId}
        and review_status = 'APPROVED' and is_active
        and topic is not null and btrim(topic) <> ''
      group by lower(btrim(topic))
      order by lower(btrim(topic))
      limit 500
    `.execute(this.db);
    return rows.map((row) => row.topic);
  }

  /**
   * Counts of the questions a template of this category and level may use: APPROVED, active,
   * and classified for this category and level or not classified at all. Draft, pending,
   * rejected and archived questions are never counted.
   */
  async questionPools(
    organizationId: string,
    categoryId: string,
    examLevelId: string,
  ): Promise<{ topic: string | null; difficulty: Difficulty; count: number }[]> {
    const { rows } = await sql<{ topic: string | null; difficulty: Difficulty; total: string }>`
      select nullif(lower(btrim(coalesce(topic, ''))), '') as topic, difficulty,
        count(*) as total
      from questions
      where organization_id = ${organizationId}
        and review_status = 'APPROVED' and is_active
        and (category_id is null or category_id = ${categoryId})
        and (exam_level_id is null or exam_level_id = ${examLevelId})
      group by 1, 2
    `.execute(this.db);
    return rows.map((row) => ({
      topic: row.topic,
      difficulty: row.difficulty,
      count: Number(row.total),
    }));
  }
}
