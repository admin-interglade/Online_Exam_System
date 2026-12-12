import type { DbExecutor } from '../../database/transaction.js';
import { qualifiedLevelIds } from '../level-eligibility/index.js';

import { type MaterialListRow, StudyMaterialsRepository } from './study-materials.repository.js';
import { type Difficulty, studentMayDownload } from './study-materials.rules.js';

/**
 * What the improvement plan needs from the library (docs/improvement-plan-api.md, decision 6).
 * Visibility is the library's own rule (`StudyMaterialsRepository.visibleForStudent` uses the
 * same predicate as the student list and open/download); nothing here re-implements it.
 */

/** A material a student may see, as a recommendation candidate. Never a storage key or URL. */
export interface VisibleMaterial {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly difficulty: Difficulty | null;
  readonly levelId: string | null;
  readonly categoryId: string | null;
  readonly sectionId: string | null;
  readonly topicId: string | null;
  readonly sectionName: string | null;
  readonly topicName: string | null;
  readonly downloadAllowed: boolean;
  readonly publishedAt: Date | null;
}

export interface MaterialTaxonomy {
  readonly sections: readonly { id: string; name: string }[];
  readonly topics: readonly { id: string; sectionId: string; name: string }[];
}

function toVisible(row: MaterialListRow): VisibleMaterial {
  return {
    id: row.id,
    title: row.title,
    type: row.material_type,
    difficulty: row.difficulty,
    levelId: row.exam_level_id,
    categoryId: row.category_id,
    sectionId: row.section_id,
    topicId: row.topic_id,
    sectionName: row.section_name,
    topicName: row.topic_name,
    downloadAllowed: studentMayDownload(row.material_type, row.download_allowed),
    publishedAt: row.published_at,
  };
}

async function scopeOf(db: DbExecutor, repository: StudyMaterialsRepository, studentId: string) {
  const student = await repository.findStudent(studentId);
  if (!student) return null;
  return {
    organizationId: student.organization_id,
    schoolId: student.school_id,
    categoryId: student.category_id,
    qualifiedLevelIds: await qualifiedLevelIds(db, student.user_id),
  };
}

/** Published materials of a section or topic that this student may see. */
export async function visibleMaterialsForStudent(
  db: DbExecutor,
  studentId: string,
  filter: { sectionId?: string; topicId?: string },
  limit = 200,
): Promise<VisibleMaterial[]> {
  const repository = new StudyMaterialsRepository(db);
  const scope = await scopeOf(db, repository, studentId);
  if (!scope) return [];
  const rows = await repository.visibleForStudent(scope, { filters: filter, limit });
  return rows.map(toVisible);
}

/** Which of `ids` this student may still see (archived or hidden ones are missing). */
export async function visibleMaterialsByIds(
  db: DbExecutor,
  studentId: string,
  ids: readonly string[],
): Promise<VisibleMaterial[]> {
  const repository = new StudyMaterialsRepository(db);
  const scope = await scopeOf(db, repository, studentId);
  if (!scope) return [];
  const rows = await repository.visibleForStudent(scope, { ids, limit: Math.max(ids.length, 1) });
  return rows.map(toVisible);
}

/** The organization's active sections and topics, to match result names to the library. */
export async function materialTaxonomy(
  db: DbExecutor,
  organizationId: string,
): Promise<MaterialTaxonomy> {
  const repository = new StudyMaterialsRepository(db);
  const [sections, topics] = await Promise.all([
    repository.listSections(organizationId),
    repository.listTopics(organizationId),
  ]);
  return {
    sections: sections.map((row) => ({ id: row.id, name: row.name })),
    topics: topics.map((row) => ({ id: row.id, sectionId: row.section_id, name: row.name })),
  };
}
