import { type Insertable, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  QuestionImportRowsTable,
  QuestionImportsTable,
  QuestionsTable,
} from './question-import.tables.js';

type NewImport = Insertable<QuestionImportsTable>;
type NewQuestion = Insertable<QuestionsTable>;
type NewRow = Insertable<QuestionImportRowsTable>;

/** Data access for bulk question import. Every query is scoped to one organization. */
export class QuestionImportRepository {
  constructor(private readonly db: DbExecutor) {}

  /** Serializes imports of one organization (released at commit). */
  async lockOrganization(organizationId: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`question-import:${organizationId}`}, 0))`.execute(
      this.db,
    );
  }

  /** Active and inactive categories (an organization has a handful). */
  listCategories(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'code', 'name', 'is_active'])
      .where('organization_id', '=', organizationId)
      .limit(500)
      .execute();
  }

  /** Exam levels, for the optional `exam_level` column. */
  listLevels(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'code', 'name', 'is_active'])
      .where('organization_id', '=', organizationId)
      .limit(100)
      .execute();
  }

  /** Existing questions of the given categories, for duplicate detection. */
  candidates(organizationId: string, categoryIds: readonly string[], limit: number) {
    if (categoryIds.length === 0) return Promise.resolve([]);
    return this.db
      .selectFrom('questions')
      .select(['id', 'stem', 'category_id', 'difficulty'])
      .where('organization_id', '=', organizationId)
      .where('category_id', 'in', [...categoryIds])
      .orderBy('created_at', 'desc')
      .limit(limit)
      .execute();
  }

  /** The newest import of exactly these files that imported something, since `since`. */
  findRecentByFiles(organizationId: string, fileSha: string, imagesSha: string, since: Date) {
    return this.db
      .selectFrom('question_imports')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('file_sha256', '=', fileSha)
      .where('images_sha256', '=', imagesSha)
      .where('imported_count', '>', 0)
      .where('created_at', '>=', since)
      .orderBy('created_at', 'desc')
      .executeTakeFirst();
  }

  findImport(organizationId: string, id: string) {
    return this.db
      .selectFrom('question_imports')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  listRows(importId: string) {
    return this.db
      .selectFrom('question_import_rows')
      .selectAll()
      .where('import_id', '=', importId)
      .orderBy('row_number')
      .execute();
  }

  async insertImport(values: NewImport): Promise<void> {
    await this.db.insertInto('question_imports').values(values).execute();
  }

  async insertQuestions(values: readonly NewQuestion[]): Promise<void> {
    if (values.length === 0) return;
    await this.db
      .insertInto('questions')

      .values([...values])
      .execute();
  }

  async insertRows(values: readonly NewRow[]): Promise<void> {
    if (values.length === 0) return;
    await this.db
      .insertInto('question_import_rows')
      .values([...values])
      .execute();
  }
}
