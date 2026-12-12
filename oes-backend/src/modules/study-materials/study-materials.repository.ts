import { type Expression, sql, type SqlBool } from 'kysely';

import type { SortField } from '../../common/http/pagination.js';
import type { DbExecutor } from '../../database/transaction.js';

import {
  type Difficulty,
  escapeLike,
  MATERIAL_TYPES,
  type MaterialStatus,
  type VisibilityType,
} from './study-materials.rules.js';
import type { StudyMaterialRow } from './study-materials.tables.js';

/**
 * Data access of the study material library. Every query takes the organization; nothing here
 * decides who may see what except the student visibility predicate, which mirrors
 * `isVisibleToStudent` in the rules file (the same rule, expressed for paged SQL).
 */

/** A material with the names of its classification, as lists and details show it. */
export interface MaterialListRow {
  id: string;
  organization_id: string;
  school_id: string | null;
  exam_level_id: string | null;
  category_id: string | null;
  section_id: string | null;
  topic_id: string | null;
  title: string;
  description: string | null;
  material_type: string;
  difficulty: Difficulty | null;
  status: MaterialStatus;
  download_allowed: boolean;
  storage_key: string | null;
  external_url: string | null;
  has_content: boolean;
  file_name: string | null;
  size_bytes: string | null;
  content_type: string | null;
  video_provider: string | null;
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
  level_name: string | null;
  category_name: string | null;
  section_name: string | null;
  topic_name: string | null;
  visibility_type: VisibilityType;
  created_by_name: string | null;
  /** Only selected by `findById`. */
  content?: string | null;
}

export interface AdminFilters {
  levelId?: string | undefined;
  categoryId?: string | undefined;
  sectionId?: string | undefined;
  topicId?: string | undefined;
  difficulty?: Difficulty | undefined;
  type?: string | undefined;
  status?: MaterialStatus | undefined;
  visibility?: VisibilityType | undefined;
  search?: string | undefined;
}

/** The student a library query is for. */
export interface StudentScope {
  organizationId: string;
  schoolId: string | null;
  categoryId: string | null;
  qualifiedLevelIds: readonly string[];
}

export type StudentFilters = Omit<AdminFilters, 'status' | 'visibility'>;

const SORT_COLUMNS = {
  updatedAt: sql`m.updated_at`,
  createdAt: sql`m.created_at`,
  title: sql`lower(m.title)`,
  publishedAt: sql`m.published_at`,
} as const;

const LIST_SELECT = sql`
  select m.id, m.organization_id, m.school_id, m.exam_level_id, m.category_id, m.section_id,
         m.topic_id, m.title, m.description, m.material_type, m.difficulty, m.status,
         m.download_allowed, m.storage_key, m.external_url,
         (m.content is not null and btrim(m.content) <> '') as has_content,
         m.file_name, m.size_bytes::text as size_bytes, m.content_type, m.video_provider,
         m.published_at, m.created_at, m.updated_at,
         l.name as level_name, c.name as category_name, s.name as section_name,
         t.name as topic_name, coalesce(v.visibility_type, 'ALL_STUDENTS') as visibility_type,
         u.display_name as created_by_name
`;

const JOINS = sql`
  from study_materials m
  left join exam_levels l on l.id = m.exam_level_id
  left join student_categories c on c.id = m.category_id
  left join study_material_sections s on s.id = m.section_id
  left join study_material_topics t on t.id = m.topic_id
  left join study_material_visibility v on v.material_id = m.id
  left join users u on u.id = m.created_by
`;

const and = (conditions: readonly Expression<SqlBool>[]) =>
  conditions.length === 0 ? sql`true` : sql.join(conditions, sql` and `);

function filterConditions(filters: AdminFilters): Expression<SqlBool>[] {
  const conditions: Expression<SqlBool>[] = [];
  if (filters.levelId) conditions.push(sql<SqlBool>`m.exam_level_id = ${filters.levelId}`);
  if (filters.categoryId) conditions.push(sql<SqlBool>`m.category_id = ${filters.categoryId}`);
  if (filters.sectionId) conditions.push(sql<SqlBool>`m.section_id = ${filters.sectionId}`);
  if (filters.topicId) conditions.push(sql<SqlBool>`m.topic_id = ${filters.topicId}`);
  if (filters.difficulty) conditions.push(sql<SqlBool>`m.difficulty = ${filters.difficulty}`);
  if (filters.type) conditions.push(sql<SqlBool>`m.material_type = ${filters.type}`);
  if (filters.status) conditions.push(sql<SqlBool>`m.status = ${filters.status}`);
  if (filters.visibility) {
    conditions.push(
      sql<SqlBool>`coalesce(v.visibility_type, 'ALL_STUDENTS') = ${filters.visibility}`,
    );
  }
  if (filters.search) {
    const pattern = `%${escapeLike(filters.search)}%`;
    conditions.push(
      sql<SqlBool>`(m.title ilike ${pattern} or coalesce(m.description, '') ilike ${pattern})`,
    );
  }
  return conditions;
}

/** The rule of `isVisibleToStudent`, for a query that already joined `v` (visibility). */
function studentConditions(scope: StudentScope): Expression<SqlBool>[] {
  const levels = sql`${sql.val(scope.qualifiedLevelIds)}::uuid[]`;
  const category = scope.categoryId
    ? sql`or (v.visibility_type = 'SPECIFIC_CATEGORIES' and exists (
        select 1 from study_material_visibility_categories vc
        where vc.material_id = m.id and vc.category_id = ${scope.categoryId}))`
    : sql``;
  return [
    sql<SqlBool>`m.organization_id = ${scope.organizationId}`,
    sql<SqlBool>`m.status = 'PUBLISHED'`,
    sql<SqlBool>`m.material_type in (${sql.join(MATERIAL_TYPES.map((type) => sql.lit(type)))})`,
    scope.schoolId
      ? sql<SqlBool>`(m.school_id is null or m.school_id = ${scope.schoolId})`
      : sql<SqlBool>`m.school_id is null`,
    sql<SqlBool>`(
      coalesce(v.visibility_type, 'ALL_STUDENTS') = 'ALL_STUDENTS'
      ${category}
      or (v.visibility_type = 'NON_QUALIFIED_STUDENTS' and m.exam_level_id is not null
          and not (m.exam_level_id = any(${levels})))
    )`,
  ];
}

export class StudyMaterialsRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- reading ---------------------------------------------------------------------------------

  private async run(
    conditions: readonly Expression<SqlBool>[],
    order: ReturnType<typeof sql>,
    limit: number,
    offset: number,
    withContent = false,
  ): Promise<MaterialListRow[]> {
    const result = await sql<MaterialListRow>`
      ${LIST_SELECT}${withContent ? sql`, m.content` : sql``}
      ${JOINS}
      where ${and(conditions)}
      order by ${order}
      limit ${limit} offset ${offset}
    `.execute(this.db);
    return result.rows;
  }

  private async count(conditions: readonly Expression<SqlBool>[]): Promise<number> {
    const result = await sql<{ total: string }>`
      select count(*) as total
      from study_materials m
      left join study_material_visibility v on v.material_id = m.id
      where ${and(conditions)}
    `.execute(this.db);
    return Number(result.rows[0]?.total ?? 0);
  }

  private orderBy(sort: readonly SortField<keyof typeof SORT_COLUMNS>[], fallback: string) {
    const parts = sort.map(
      (item) => sql`${SORT_COLUMNS[item.field]} ${sql.raw(item.direction)} nulls last`,
    );
    return sql.join([...parts, sql.raw(fallback)]);
  }

  async listForAdmin(
    organizationId: string,
    filters: AdminFilters,
    sort: readonly SortField<keyof typeof SORT_COLUMNS>[],
    limit: number,
    offset: number,
  ) {
    const conditions = [
      sql<SqlBool>`m.organization_id = ${organizationId}`,
      ...filterConditions(filters),
    ];
    const [rows, total] = await Promise.all([
      this.run(conditions, this.orderBy(sort, 'm.id'), limit, offset),
      this.count(conditions),
    ]);
    return { rows, total };
  }

  async findForAdmin(organizationId: string, id: string): Promise<MaterialListRow | undefined> {
    const rows = await this.run(
      [sql<SqlBool>`m.organization_id = ${organizationId}`, sql<SqlBool>`m.id = ${id}`],
      sql`m.id`,
      1,
      0,
      true,
    );
    return rows[0];
  }

  /** Locks the row for the rest of the transaction (state changes and updates). */
  async lock(organizationId: string, id: string): Promise<StudyMaterialRow | undefined> {
    return this.db
      .selectFrom('study_materials')
      .selectAll()
      .where('id', '=', id)
      .where('organization_id', '=', organizationId)
      .forUpdate()
      .executeTakeFirst();
  }

  async listForStudent(
    scope: StudentScope,
    filters: StudentFilters,
    sort: readonly SortField<'publishedAt' | 'title'>[],
    limit: number,
    offset: number,
  ) {
    const conditions = [...studentConditions(scope), ...filterConditions(filters)];
    const [rows, total] = await Promise.all([
      this.run(conditions, this.orderBy(sort, 'm.id'), limit, offset),
      this.count(conditions),
    ]);
    return { rows, total };
  }

  /**
   * The materials among `ids` this student may see (the same predicate as the library list),
   * or, when `ids` is omitted, those matching the classification filters. For lists of a
   * student's own recommendations, not for paging.
   */
  async visibleForStudent(
    scope: StudentScope,
    options: { ids?: readonly string[]; filters?: StudentFilters; limit: number },
  ): Promise<MaterialListRow[]> {
    const conditions = [...studentConditions(scope), ...filterConditions(options.filters ?? {})];
    if (options.ids) {
      if (options.ids.length === 0) return [];
      conditions.push(sql<SqlBool>`m.id = any(${sql.val([...options.ids])}::uuid[])`);
    }
    return this.run(conditions, sql`m.published_at desc nulls last, m.id`, options.limit, 0);
  }

  /** One material, only when it is visible to this student. */
  async findForStudent(scope: StudentScope, id: string): Promise<MaterialListRow | undefined> {
    const rows = await this.run(
      [...studentConditions(scope), sql<SqlBool>`m.id = ${id}`],
      sql`m.id`,
      1,
      0,
      true,
    );
    return rows[0];
  }

  /** The distinct classification values of everything this student can see. */
  async availableFilters(scope: StudentScope) {
    const result = await sql<{
      exam_level_id: string | null;
      category_id: string | null;
      section_id: string | null;
      topic_id: string | null;
      material_type: string;
      difficulty: Difficulty | null;
    }>`
      select distinct m.exam_level_id, m.category_id, m.section_id, m.topic_id, m.material_type,
             m.difficulty
      from study_materials m
      left join study_material_visibility v on v.material_id = m.id
      where ${and(studentConditions(scope))}
      limit 5000
    `.execute(this.db);
    return result.rows;
  }

  // --- classification lookups --------------------------------------------------------------------

  async findLevel(organizationId: string, id: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'name', 'is_active'])
      .where('id', '=', id)
      .where('organization_id', '=', organizationId)
      .executeTakeFirst();
  }

  async findCategory(organizationId: string, id: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'is_active'])
      .where('id', '=', id)
      .where('organization_id', '=', organizationId)
      .executeTakeFirst();
  }

  async findSection(organizationId: string, id: string) {
    return this.db
      .selectFrom('study_material_sections')
      .select(['id', 'name', 'is_active'])
      .where('id', '=', id)
      .where('organization_id', '=', organizationId)
      .executeTakeFirst();
  }

  async findTopic(organizationId: string, id: string) {
    return this.db
      .selectFrom('study_material_topics')
      .select(['id', 'name', 'is_active', 'section_id'])
      .where('id', '=', id)
      .where('organization_id', '=', organizationId)
      .executeTakeFirst();
  }

  async listLevels(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'name'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('sequence')
      .execute();
  }

  async listCategories(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('priority')
      .orderBy('name')
      .execute();
  }

  async listSections(organizationId: string) {
    return this.db
      .selectFrom('study_material_sections')
      .select(['id', 'name', 'sort_order', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('sort_order')
      .orderBy(sql`lower(name)`)
      .execute();
  }

  async listTopics(organizationId: string) {
    return this.db
      .selectFrom('study_material_topics')
      .select(['id', 'section_id', 'name', 'sort_order', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('sort_order')
      .orderBy(sql`lower(name)`)
      .execute();
  }

  /** Names for ids the student filters report (levels, categories, sections, topics). */
  async namesOf(
    table:
      'exam_levels' | 'student_categories' | 'study_material_sections' | 'study_material_topics',
    organizationId: string,
    ids: readonly string[],
  ) {
    if (ids.length === 0) return [];
    return this.db
      .selectFrom(table)
      .select(['id', 'name'])
      .where('organization_id', '=', organizationId)
      .where('id', 'in', ids)
      .execute();
  }

  async insertSection(organizationId: string, name: string, userId: string) {
    const { rows } = await sql<{
      id: string;
      name: string;
      sort_order: number;
      is_active: boolean;
    }>`
      insert into study_material_sections (organization_id, name, sort_order, created_by, updated_by)
      values (${organizationId}, ${name},
        coalesce((select max(sort_order) + 1 from study_material_sections
                  where organization_id = ${organizationId}), 0), ${userId}, ${userId})
      returning id, name, sort_order, is_active
    `.execute(this.db);
    return rows[0];
  }

  async insertTopic(organizationId: string, sectionId: string, name: string, userId: string) {
    const { rows } = await sql<{
      id: string;
      section_id: string;
      name: string;
      sort_order: number;
      is_active: boolean;
    }>`
      insert into study_material_topics
        (organization_id, section_id, name, sort_order, created_by, updated_by)
      values (${organizationId}, ${sectionId}, ${name},
        coalesce((select max(sort_order) + 1 from study_material_topics
                  where section_id = ${sectionId}), 0), ${userId}, ${userId})
      returning id, section_id, name, sort_order, is_active
    `.execute(this.db);
    return rows[0];
  }

  // --- writing -----------------------------------------------------------------------------------

  async insert(values: {
    organizationId: string;
    userId: string;
    title: string;
    description: string | null;
    type: string;
    levelId: string | null;
    categoryId: string | null;
    sectionId: string | null;
    topicId: string | null;
    difficulty: Difficulty | null;
    downloadAllowed: boolean;
    content: string | null;
  }): Promise<string> {
    const row = await this.db
      .insertInto('study_materials')
      .values({
        organization_id: values.organizationId,
        title: values.title,
        description: values.description,
        material_type: values.type as StudyMaterialRow['material_type'],
        exam_level_id: values.levelId,
        category_id: values.categoryId,
        section_id: values.sectionId,
        topic_id: values.topicId,
        difficulty: values.difficulty,
        download_allowed: values.downloadAllowed,
        content: values.content,
        status: 'DRAFT',
        is_published: false,
        school_id: null,
        exam_id: null,
        storage_key: null,
        external_url: null,
        content_type: null,
        size_bytes: null,
        published_at: null,
        file_name: null,
        checksum_sha256: null,
        video_provider: null,
        video_reference: null,
        published_by: null,
        archived_at: null,
        created_by: values.userId,
        updated_by: values.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /** Changes columns of one organization's material. `is_published` follows `status` here. */
  async update(
    organizationId: string,
    id: string,
    patch: Partial<{
      title: string;
      description: string | null;
      material_type: StudyMaterialRow['material_type'];
      exam_level_id: string | null;
      category_id: string | null;
      section_id: string | null;
      topic_id: string | null;
      difficulty: Difficulty | null;
      download_allowed: boolean;
      content: string | null;
      storage_key: string | null;
      external_url: string | null;
      content_type: string | null;
      size_bytes: number | null;
      file_name: string | null;
      checksum_sha256: string | null;
      video_provider: string | null;
      video_reference: string | null;
      status: MaterialStatus;
      published_at: Date | null;
      published_by: string | null;
      archived_at: Date | null;
      updated_by: string;
    }>,
  ): Promise<void> {
    const flag = patch.status === undefined ? {} : { is_published: patch.status === 'PUBLISHED' };
    await this.db
      .updateTable('study_materials')
      .set({ ...patch, ...flag })
      .where('id', '=', id)
      .where('organization_id', '=', organizationId)
      .execute();
  }

  // --- visibility --------------------------------------------------------------------------------

  async visibilityCategories(materialIds: readonly string[]) {
    if (materialIds.length === 0) return [];
    return this.db
      .selectFrom('study_material_visibility_categories as vc')
      .innerJoin('student_categories as c', 'c.id', 'vc.category_id')
      .select(['vc.material_id', 'c.id', 'c.name'])
      .where('vc.material_id', 'in', materialIds)
      .orderBy('c.name')
      .execute();
  }

  async visibilityOf(materialId: string) {
    const row = await this.db
      .selectFrom('study_material_visibility')
      .select('visibility_type')
      .where('material_id', '=', materialId)
      .executeTakeFirst();
    const categories = await this.db
      .selectFrom('study_material_visibility_categories')
      .select('category_id')
      .where('material_id', '=', materialId)
      .execute();
    return {
      type: row?.visibility_type ?? 'ALL_STUDENTS',
      categoryIds: categories.map((item) => item.category_id),
    };
  }

  /** Replaces the setting: the type row and the category rows change together. */
  async replaceVisibility(
    materialId: string,
    type: VisibilityType,
    categoryIds: readonly string[],
  ): Promise<void> {
    await this.db
      .insertInto('study_material_visibility')
      .values({ material_id: materialId, visibility_type: type })
      .onConflict((oc) => oc.column('material_id').doUpdateSet({ visibility_type: type }))
      .execute();
    await this.db
      .deleteFrom('study_material_visibility_categories')
      .where('material_id', '=', materialId)
      .execute();
    if (categoryIds.length > 0) {
      await this.db
        .insertInto('study_material_visibility_categories')
        .values(
          categoryIds.map((categoryId) => ({ material_id: materialId, category_id: categoryId })),
        )
        .execute();
    }
  }

  /** Of `ids`, the ones that are active categories of the organization. */
  async activeCategoryIds(organizationId: string, ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .selectFrom('student_categories')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .where('id', 'in', ids)
      .execute();
    return rows.map((row) => row.id);
  }

  // --- usage -------------------------------------------------------------------------------------

  async logAccess(values: {
    organizationId: string;
    materialId: string;
    studentId: string;
    action: 'VIEW' | 'DOWNLOAD' | 'DOWNLOAD_DENIED';
  }) {
    await this.db
      .insertInto('study_material_access_logs')
      .values({
        organization_id: values.organizationId,
        material_id: values.materialId,
        student_id: values.studentId,
        action: values.action,
      })
      .execute();
  }

  async logDownload(values: {
    organizationId: string;
    materialId: string;
    studentId: string;
    status: 'ISSUED' | 'DENIED';
    ipHash: string | null;
    userAgent: string | null;
  }) {
    await this.db
      .insertInto('study_material_downloads')
      .values({
        organization_id: values.organizationId,
        material_id: values.materialId,
        student_id: values.studentId,
        status: values.status,
        ip_hash: values.ipHash,
        user_agent: values.userAgent,
      })
      .execute();
  }

  // --- students ----------------------------------------------------------------------------------

  async findStudent(userId: string) {
    return this.db
      .selectFrom('student_profiles')
      .select(['user_id', 'organization_id', 'school_id', 'category_id'])
      .where('user_id', '=', userId)
      .executeTakeFirst();
  }
}
