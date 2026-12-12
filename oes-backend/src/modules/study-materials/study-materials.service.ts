import { createHash } from 'node:crypto';

import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { generateStorageKey } from '../../common/security/upload-policy.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { getRequestContext } from '../../observability/request-context.js';
import { qualifiedLevelIds } from '../level-eligibility/index.js';

import {
  type MaterialListRow,
  type StudentScope,
  StudyMaterialsRepository,
} from './study-materials.repository.js';
import {
  allowedActions,
  type ClassificationField,
  classificationIssues,
  classifyUpload,
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  hashIp,
  hasSource,
  isFileType,
  isVisibleToStudent,
  MATERIAL_LIMITS,
  MATERIAL_STATUSES,
  MATERIAL_TYPES,
  type MaterialStatus,
  publishIssues,
  sanitizeArticleHtml,
  STATUS_LABELS,
  studentMayDownload,
  truncateUserAgent,
  TYPE_LABELS,
  validateVideoUrl,
  VISIBILITY_LABELS,
  VISIBILITY_TYPES,
  visibilityIssues,
  type VisibilitySetting,
} from './study-materials.rules.js';
import type {
  CreateMaterialBody,
  DownloadDto,
  ListMaterialsQuery,
  MaterialDto,
  PreviewDto,
  StudentDetailDto,
  StudentFiltersDto,
  StudentListQuery,
  StudentSummaryDto,
  UpdateMaterialBody,
  VideoBody,
  VisibilityBody,
} from './study-materials.schemas.js';
import type { StudyMaterialRow } from './study-materials.tables.js';
import { readUploadedFile } from './study-materials.upload.js';

export interface StudyMaterialsConfig {
  readonly signedUrlTtlSeconds: number;
  readonly maxFileBytes: number;
  readonly maxVideoBytes: number;
  readonly videoProviders: readonly string[];
  /** Pepper for the stored IP hash (the cookie secret). */
  readonly ipPepper: string;
}

export interface StudyMaterialsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly storage: ObjectStorageProvider;
  readonly logger: Logger;
  readonly config: StudyMaterialsConfig;
  readonly now?: () => Date;
}

type StudentContext = StudentScope & { studentId: string };

const iso = (value: Date | null) => value?.toISOString() ?? null;
const notFound = () => new AppError('STUDY_MATERIAL_NOT_FOUND');
const sameInstant = (a: Date, b: string) => a.getTime() === new Date(b).getTime();

const toNamed = (id: string | null, name: string | null) =>
  id !== null && name !== null ? { id, name } : null;

/**
 * The study material library: the Portal Admin's management side and the student's reading side.
 *
 * The organization is always the caller's (a Portal Admin's session, a student's profile), and a
 * material of another organization is a 404. `is_published` follows `status` in the same
 * statement. Students are never given a storage key: files are reached through short-lived signed
 * URLs, and visibility is evaluated on every list, open and download.
 */
export class StudyMaterialsService {
  constructor(private readonly deps: StudyMaterialsDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository(db: DbExecutor = this.deps.db) {
    return new StudyMaterialsRepository(db);
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  private canManage(principal: Principal) {
    return principal.permissions.includes('study-materials:manage');
  }

  // --- mapping -----------------------------------------------------------------------------------

  private toDto(
    row: MaterialListRow,
    categories: ReadonlyMap<string, { id: string; name: string }[]>,
    canManage: boolean,
  ): MaterialDto {
    const linked = categories.get(row.id) ?? [];
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      type: row.material_type,
      level: toNamed(row.exam_level_id, row.level_name),
      category: toNamed(row.category_id, row.category_name),
      section: toNamed(row.section_id, row.section_name),
      topic: toNamed(row.topic_id, row.topic_name),
      difficulty: row.difficulty,
      visibility: {
        type: row.visibility_type,
        categoryIds: linked.map((item) => item.id),
        categories: linked,
      },
      downloadAllowed: row.download_allowed,
      status: row.status,
      hasSource: hasSource({
        type: row.material_type,
        storageKey: row.storage_key,
        externalUrl: row.external_url,
        content: row.has_content ? 'x' : null,
      }),
      fileName: row.file_name,
      fileSize: row.size_bytes === null ? null : Number(row.size_bytes),
      contentType: row.content_type,
      externalUrl: row.external_url,
      videoProvider: row.video_provider,
      ...(row.content === undefined
        ? {}
        : { content: row.material_type === 'ARTICLE' ? row.content : null }),
      publishedAt: iso(row.published_at),
      updatedAt: row.updated_at.toISOString(),
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_by_name,
      allowedActions: allowedActions(row.status, row.material_type, canManage),
    };
  }

  private async categoriesOf(rows: readonly MaterialListRow[]) {
    const linked = await this.repository().visibilityCategories(
      rows.filter((row) => row.visibility_type === 'SPECIFIC_CATEGORIES').map((row) => row.id),
    );
    const map = new Map<string, { id: string; name: string }[]>();
    for (const item of linked) {
      const list = map.get(item.material_id) ?? [];
      list.push({ id: item.id, name: item.name });
      map.set(item.material_id, list);
    }
    return map;
  }

  private async detail(principal: Principal, organizationId: string, id: string) {
    const row = await this.repository().findForAdmin(organizationId, id);
    if (!row) throw notFound();
    return this.toDto(row, await this.categoriesOf([row]), this.canManage(principal));
  }

  // --- options -----------------------------------------------------------------------------------

  async options(principal: Principal) {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const [levels, categories, sections, topics] = await Promise.all([
      repository.listLevels(organizationId),
      repository.listCategories(organizationId),
      repository.listSections(organizationId),
      repository.listTopics(organizationId),
    ]);
    const { config } = this.deps;
    return {
      levels,
      categories,
      sections: sections.map((section) => ({
        id: section.id,
        name: section.name,
        sortOrder: section.sort_order,
        isActive: section.is_active,
        topics: topics
          .filter((topic) => topic.section_id === section.id)
          .map((topic) => ({
            id: topic.id,
            name: topic.name,
            sortOrder: topic.sort_order,
            isActive: topic.is_active,
          })),
      })),
      types: MATERIAL_TYPES.map((code) => ({ code, label: TYPE_LABELS[code] })),
      difficulties: DIFFICULTIES.map((code) => ({ code, label: DIFFICULTY_LABELS[code] })),
      visibilityTypes: VISIBILITY_TYPES.map((code) => ({ code, label: VISIBILITY_LABELS[code] })),
      statuses: MATERIAL_STATUSES.map((code) => ({ code, label: STATUS_LABELS[code] })),
      videoProviders: [...config.videoProviders],
      limits: {
        maxFileBytes: config.maxFileBytes,
        maxVideoBytes: config.maxVideoBytes,
        maxContentCharacters: MATERIAL_LIMITS.content,
        maxVisibilityCategories: MATERIAL_LIMITS.visibilityCategories,
        signedUrlTtlSeconds: config.signedUrlTtlSeconds,
      },
    };
  }

  // --- reading (admin) ---------------------------------------------------------------------------

  async list(principal: Principal, query: ListMaterialsQuery) {
    const organizationId = this.organizationOf(principal);
    const { rows, total } = await this.repository().listForAdmin(
      organizationId,
      query,
      query.sort,
      query.pageSize,
      (query.page - 1) * query.pageSize,
    );
    const categories = await this.categoriesOf(rows);
    const canManage = this.canManage(principal);
    return {
      items: rows.map((row) => this.toDto(row, categories, canManage)),
      pagination: buildPageMeta(query, total),
    };
  }

  async get(principal: Principal, id: string): Promise<MaterialDto> {
    return this.detail(principal, this.organizationOf(principal), id);
  }

  // --- validation helpers ------------------------------------------------------------------------

  /** Looks up the four classification values and returns the problems with them. */
  private async classificationProblems(
    repository: StudyMaterialsRepository,
    organizationId: string,
    values: {
      levelId: string | null;
      categoryId: string | null;
      sectionId: string | null;
      topicId: string | null;
    },
    activeCheck: ReadonlySet<ClassificationField>,
  ): Promise<ErrorDetail[]> {
    const [level, category, section, topic] = await Promise.all([
      values.levelId ? repository.findLevel(organizationId, values.levelId) : undefined,
      values.categoryId ? repository.findCategory(organizationId, values.categoryId) : undefined,
      values.sectionId ? repository.findSection(organizationId, values.sectionId) : undefined,
      values.topicId ? repository.findTopic(organizationId, values.topicId) : undefined,
    ]);
    const lookup = (found: { is_active: boolean } | undefined) =>
      found ? { isActive: found.is_active } : null;
    return classificationIssues(
      {
        ...values,
        level: lookup(level),
        category: lookup(category),
        section: lookup(section),
        topic: topic ? { isActive: topic.is_active, sectionId: topic.section_id } : null,
      },
      activeCheck,
    );
  }

  private async visibilityProblems(
    repository: StudyMaterialsRepository,
    organizationId: string,
    setting: VisibilitySetting,
    levelId: string | null,
  ): Promise<ErrorDetail[]> {
    const known = new Set(await repository.activeCategoryIds(organizationId, setting.categoryIds));
    return visibilityIssues(
      setting,
      levelId,
      setting.categoryIds.filter((id) => !known.has(id)),
    );
  }

  private classificationError(details: readonly ErrorDetail[]) {
    return new AppError('STUDY_MATERIAL_CLASSIFICATION_INVALID', { details });
  }

  private sanitizeContent(content: string | null | undefined): string | null | undefined {
    if (content === undefined || content === null) return content;
    const clean = sanitizeArticleHtml(content);
    if (clean.length > MATERIAL_LIMITS.content) {
      throw AppError.validation([
        {
          field: 'content',
          issue: `The article must be at most ${String(MATERIAL_LIMITS.content)} characters.`,
        },
      ]);
    }
    return clean === '' ? null : clean;
  }

  // --- create and update -------------------------------------------------------------------------

  async create(principal: Principal, body: CreateMaterialBody): Promise<MaterialDto> {
    const organizationId = this.organizationOf(principal);
    if (body.status !== undefined && body.status !== 'DRAFT') {
      throw new AppError('STUDY_MATERIAL_NOT_PUBLISHABLE', {
        message: 'A material is created as a draft. Publish it once it is complete.',
        details: [{ field: 'status', issue: 'Create the material as DRAFT, then publish it.' }],
      });
    }
    if (body.content && body.type !== 'ARTICLE') {
      throw AppError.validation([{ field: 'content', issue: 'Only articles have content.' }]);
    }
    const values = {
      levelId: body.levelId ?? null,
      categoryId: body.categoryId ?? null,
      sectionId: body.sectionId ?? null,
      topicId: body.topicId ?? null,
    };
    const repository = this.repository();
    const visibility: VisibilitySetting = {
      type: body.visibility?.type ?? 'ALL_STUDENTS',
      categoryIds: body.visibility?.categoryIds ?? [],
    };
    const issues = [
      ...(await this.classificationProblems(
        repository,
        organizationId,
        values,
        new Set<ClassificationField>(['level', 'category', 'section', 'topic']),
      )),
      ...(await this.visibilityProblems(repository, organizationId, visibility, values.levelId)),
    ];
    if (issues.length > 0) throw this.classificationError(issues);
    const content = this.sanitizeContent(body.content) ?? null;

    const id = await withTransaction(this.deps.db, async (trx) => {
      const tx = this.repository(trx);
      const created = await tx.insert({
        organizationId,
        userId: principal.userId,
        title: body.title,
        description: body.description ?? null,
        type: body.type,
        ...values,
        difficulty: body.difficulty ?? null,
        downloadAllowed: body.downloadAllowed ?? true,
        content,
      });
      await tx.replaceVisibility(created, visibility.type, visibility.categoryIds);
      return created;
    });
    await this.deps.audit.record({
      action: 'study-materials.material.created',
      outcome: 'success',
      resource: { type: 'study-material', id },
      tenant: { organizationId },
      metadata: { type: body.type, visibility: visibility.type },
    });
    return this.detail(principal, organizationId, id);
  }

  async update(principal: Principal, id: string, body: UpdateMaterialBody): Promise<MaterialDto> {
    const organizationId = this.organizationOf(principal);
    const changed: string[] = [];
    await withTransaction(this.deps.db, async (trx) => {
      const tx = this.repository(trx);
      const row = await tx.lock(organizationId, id);
      if (!row) throw notFound();
      if (row.status === 'ARCHIVED') throw new AppError('STUDY_MATERIAL_ARCHIVED');
      if (!sameInstant(row.updated_at, body.expectedUpdatedAt)) {
        throw new AppError('STUDY_MATERIAL_CONFLICT');
      }

      const type = body.type ?? row.material_type;
      const typeChanges = type !== row.material_type;
      const sourced = hasSource({
        type: row.material_type,
        storageKey: row.storage_key,
        externalUrl: row.external_url,
        content: row.content,
      });
      if (typeChanges && sourced) throw new AppError('STUDY_MATERIAL_TYPE_LOCKED');
      if (body.content && type !== 'ARTICLE') {
        throw AppError.validation([{ field: 'content', issue: 'Only articles have content.' }]);
      }

      const pick = <T>(next: T | undefined, current: T): T => (next === undefined ? current : next);
      const final = {
        levelId: pick(body.levelId, row.exam_level_id),
        categoryId: pick(body.categoryId, row.category_id),
        sectionId: pick(body.sectionId, row.section_id),
        topicId: pick(body.topicId, row.topic_id),
      };
      const active = new Set<ClassificationField>();
      if (final.levelId !== row.exam_level_id) active.add('level');
      if (final.categoryId !== row.category_id) active.add('category');
      if (final.sectionId !== row.section_id) active.add('section');
      if (final.topicId !== row.topic_id) active.add('topic');
      const issues = await this.classificationProblems(tx, organizationId, final, active);
      const visibility = await tx.visibilityOf(id);
      issues.push(
        ...(await this.visibilityProblems(tx, organizationId, visibility, final.levelId)),
      );
      if (issues.length > 0) throw this.classificationError(issues);

      const content = this.sanitizeContent(body.content);
      const patch = {
        ...(body.title === undefined ? {} : { title: body.title }),
        ...(body.description === undefined ? {} : { description: body.description }),
        ...(typeChanges ? { material_type: type } : {}),
        ...(body.levelId === undefined ? {} : { exam_level_id: body.levelId }),
        ...(body.categoryId === undefined ? {} : { category_id: body.categoryId }),
        ...(body.sectionId === undefined ? {} : { section_id: body.sectionId }),
        ...(body.topicId === undefined ? {} : { topic_id: body.topicId }),
        ...(body.difficulty === undefined ? {} : { difficulty: body.difficulty }),
        ...(body.downloadAllowed === undefined ? {} : { download_allowed: body.downloadAllowed }),
        ...(content === undefined ? {} : { content }),
        updated_by: principal.userId,
      };
      if (row.status === 'PUBLISHED') {
        const problems = await this.publishProblems(tx, organizationId, {
          id,
          title: body.title ?? row.title,
          material_type: type,
          storage_key: row.storage_key,
          external_url: row.external_url,
          content: content === undefined ? row.content : content,
          exam_level_id: final.levelId,
          category_id: final.categoryId,
          section_id: final.sectionId,
          topic_id: final.topicId,
        });
        if (problems.length > 0) {
          throw new AppError('STUDY_MATERIAL_NOT_PUBLISHABLE', { details: problems });
        }
      }
      await tx.update(organizationId, id, patch);
      changed.push(...Object.keys(body).filter((key) => key !== 'expectedUpdatedAt'));
    });
    await this.deps.audit.record({
      action: 'study-materials.material.updated',
      outcome: 'success',
      resource: { type: 'study-material', id },
      tenant: { organizationId },
      metadata: { fields: changed },
    });
    return this.detail(principal, organizationId, id);
  }

  // --- file and video ----------------------------------------------------------------------------

  async uploadFile(
    principal: Principal,
    id: string,
    body: unknown,
    contentTypeHeader: string | undefined,
  ): Promise<MaterialDto> {
    const organizationId = this.organizationOf(principal);
    const { storage, config, logger } = this.deps;
    const current = await this.repository().findForAdmin(organizationId, id);
    if (!current) throw notFound();
    if (current.status === 'ARCHIVED') throw new AppError('STUDY_MATERIAL_ARCHIVED');
    if (!isFileType(current.material_type)) {
      throw new AppError('STUDY_MATERIAL_FILE_REJECTED', {
        message: 'This type of material does not take a file.',
        details: [{ field: 'file', issue: 'This type of material does not take a file.' }],
      });
    }

    const limit = current.material_type === 'VIDEO' ? config.maxVideoBytes : config.maxFileBytes;
    const file = await readUploadedFile(body, contentTypeHeader, limit);
    const verdict = classifyUpload(current.material_type, file);
    if (!verdict.ok) {
      const details = [{ field: 'file', issue: verdict.issue }];
      throw verdict.kind === 'unsupported'
        ? new AppError('UNSUPPORTED_MEDIA_TYPE', { message: verdict.issue, details })
        : new AppError('STUDY_MATERIAL_FILE_REJECTED', { message: verdict.issue, details });
    }
    await this.scan(file.bytes);

    const checksum = createHash('sha256').update(file.bytes).digest('hex');
    const key = generateStorageKey(organizationId, 'study-materials', verdict.type);
    await storage.putObject({
      key,
      body: file.bytes,
      contentType: verdict.contentType,
      checksumSha256: checksum,
    });

    const replaced: { previousKey: string | null } = { previousKey: null };
    try {
      await withTransaction(this.deps.db, async (trx) => {
        const tx = this.repository(trx);
        const row = await tx.lock(organizationId, id);
        if (!row) throw notFound();
        if (row.status === 'ARCHIVED') throw new AppError('STUDY_MATERIAL_ARCHIVED');
        if (row.material_type !== current.material_type) {
          throw new AppError('STUDY_MATERIAL_CONFLICT');
        }
        replaced.previousKey = row.storage_key;
        await tx.update(organizationId, id, {
          storage_key: key,
          content_type: verdict.contentType,
          size_bytes: file.bytes.byteLength,
          file_name: file.name,
          checksum_sha256: checksum,
          updated_by: principal.userId,
        });
      });
    } catch (error) {
      await storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    if (replaced.previousKey !== null) {
      await storage.deleteObject(replaced.previousKey).catch((error: unknown) => {
        logger.warn(
          { err: error, materialId: id },
          'could not delete a replaced study material file',
        );
      });
    }
    await this.deps.audit.record({
      action: 'study-materials.material.file-replaced',
      outcome: 'success',
      resource: { type: 'study-material', id },
      tenant: { organizationId },
      metadata: {
        replaced: replaced.previousKey !== null,
        contentType: verdict.contentType,
        sizeBytes: file.bytes.byteLength,
        checksumSha256: checksum,
      },
    });
    return this.detail(principal, organizationId, id);
  }

  /** The virus-scan hook of the storage port. A failed scan counts as not clean. */
  private async scan(bytes: Uint8Array): Promise<void> {
    const { storage, logger } = this.deps;
    if (!storage.scanUpload) return;
    let clean = false;
    try {
      clean = (await storage.scanUpload(bytes)).clean;
    } catch (error) {
      logger.error({ err: error }, 'study material upload scan failed');
    }
    if (!clean) {
      throw new AppError('STUDY_MATERIAL_FILE_REJECTED', {
        message: 'The file did not pass the security check and was not saved.',
        details: [{ field: 'file', issue: 'The file did not pass the security check.' }],
      });
    }
  }

  async setVideo(principal: Principal, id: string, body: VideoBody): Promise<MaterialDto> {
    const organizationId = this.organizationOf(principal);
    const verdict = validateVideoUrl(body.videoUrl, this.deps.config.videoProviders);
    await withTransaction(this.deps.db, async (trx) => {
      const tx = this.repository(trx);
      const row = await tx.lock(organizationId, id);
      if (!row) throw notFound();
      if (row.status === 'ARCHIVED') throw new AppError('STUDY_MATERIAL_ARCHIVED');
      if (row.material_type !== 'VIDEO_LINK') {
        throw new AppError('STUDY_MATERIAL_VIDEO_URL_INVALID', {
          message: 'Only a video link material takes a video link.',
          details: [{ field: 'videoType', issue: 'This material is not a video link.' }],
        });
      }
      if (!verdict.ok) {
        throw new AppError('STUDY_MATERIAL_VIDEO_URL_INVALID', {
          message: verdict.issue,
          details: [{ field: 'videoUrl', issue: verdict.issue }],
        });
      }
      await tx.update(organizationId, id, {
        external_url: verdict.url,
        video_provider: verdict.provider,
        video_reference: verdict.reference,
        updated_by: principal.userId,
      });
    });
    await this.deps.audit.record({
      action: 'study-materials.material.video-set',
      outcome: 'success',
      resource: { type: 'study-material', id },
      tenant: { organizationId },
      metadata: { provider: verdict.ok ? verdict.provider : null },
    });
    return this.detail(principal, organizationId, id);
  }

  // --- visibility --------------------------------------------------------------------------------

  async setVisibility(
    principal: Principal,
    id: string,
    body: VisibilityBody,
  ): Promise<MaterialDto> {
    const organizationId = this.organizationOf(principal);
    const next: VisibilitySetting = {
      type: body.type,
      categoryIds: body.categoryIds,
    };
    let previous: VisibilitySetting = { type: 'ALL_STUDENTS', categoryIds: [] };
    await withTransaction(this.deps.db, async (trx) => {
      const tx = this.repository(trx);
      const row = await tx.lock(organizationId, id);
      if (!row) throw notFound();
      if (row.status === 'ARCHIVED') throw new AppError('STUDY_MATERIAL_ARCHIVED');
      const issues = await this.visibilityProblems(tx, organizationId, next, row.exam_level_id);
      if (issues.length > 0) throw this.classificationError(issues);
      previous = await tx.visibilityOf(id);
      await tx.replaceVisibility(id, next.type, next.categoryIds);
      await tx.update(organizationId, id, { updated_by: principal.userId });
    });
    await this.deps.audit.record({
      action: 'study-materials.material.visibility-changed',
      outcome: 'success',
      resource: { type: 'study-material', id },
      tenant: { organizationId },
      metadata: {
        previousType: previous.type,
        previousCategoryIds: previous.categoryIds,
        type: next.type,
        categoryIds: next.categoryIds,
      },
    });
    return this.detail(principal, organizationId, id);
  }

  // --- status changes ----------------------------------------------------------------------------

  /** Everything that stops this row being shown to students, as `details[]`. */
  private async publishProblems(
    repository: StudyMaterialsRepository,
    organizationId: string,
    row: Pick<
      StudyMaterialRow,
      | 'id'
      | 'title'
      | 'material_type'
      | 'storage_key'
      | 'external_url'
      | 'content'
      | 'exam_level_id'
      | 'category_id'
      | 'section_id'
      | 'topic_id'
    >,
  ): Promise<ErrorDetail[]> {
    const visibility = await repository.visibilityOf(row.id);
    const known = new Set(
      await repository.activeCategoryIds(organizationId, visibility.categoryIds),
    );
    return publishIssues({
      title: row.title,
      type: row.material_type,
      storageKey: row.storage_key,
      externalUrl: row.external_url,
      content: row.content,
      visibility,
      levelId: row.exam_level_id,
      categoryId: row.category_id,
      classification: await this.classificationProblems(
        repository,
        organizationId,
        {
          levelId: row.exam_level_id,
          categoryId: row.category_id,
          sectionId: row.section_id,
          topicId: row.topic_id,
        },
        new Set<ClassificationField>(['level', 'category', 'section', 'topic']),
      ),
      unknownVisibilityCategoryIds: visibility.categoryIds.filter((item) => !known.has(item)),
    });
  }

  /**
   * Moves a material between statuses under a row lock. `from` lists the statuses the move
   * starts from; a material already in the target status is returned unchanged (idempotent).
   */
  private async transition(
    principal: Principal,
    id: string,
    move: {
      to: MaterialStatus;
      from: readonly MaterialStatus[];
      action: string;
      check?: (
        tx: StudyMaterialsRepository,
        organizationId: string,
        row: StudyMaterialRow,
      ) => Promise<void>;
    },
  ): Promise<MaterialDto> {
    const organizationId = this.organizationOf(principal);
    const now = this.now();
    const outcome = { moved: false };
    await withTransaction(this.deps.db, async (trx) => {
      const tx = this.repository(trx);
      const row = await tx.lock(organizationId, id);
      if (!row) throw notFound();
      if (row.status === move.to) return;
      if (!move.from.includes(row.status)) {
        throw row.status === 'ARCHIVED'
          ? new AppError('STUDY_MATERIAL_ARCHIVED')
          : AppError.conflict('This study material is not in a state that allows this.');
      }
      await move.check?.(tx, organizationId, row);
      await tx.update(organizationId, id, {
        status: move.to,
        updated_by: principal.userId,
        ...(move.to === 'PUBLISHED' ? { published_at: now, published_by: principal.userId } : {}),
        archived_at: move.to === 'ARCHIVED' ? now : null,
      });
      outcome.moved = true;
    });
    if (outcome.moved) {
      await this.deps.audit.record({
        action: `study-materials.material.${move.action}`,
        outcome: 'success',
        resource: { type: 'study-material', id },
        tenant: { organizationId },
        metadata: {},
      });
    }
    return this.detail(principal, organizationId, id);
  }

  publish(principal: Principal, id: string) {
    return this.transition(principal, id, {
      to: 'PUBLISHED',
      from: ['DRAFT'],
      action: 'published',
      check: async (tx, organizationId, row) => {
        const details = await this.publishProblems(tx, organizationId, row);
        if (details.length > 0) throw new AppError('STUDY_MATERIAL_NOT_PUBLISHABLE', { details });
      },
    });
  }

  unpublish(principal: Principal, id: string) {
    return this.transition(principal, id, {
      to: 'DRAFT',
      from: ['PUBLISHED'],
      action: 'unpublished',
    });
  }

  archive(principal: Principal, id: string) {
    return this.transition(principal, id, {
      to: 'ARCHIVED',
      from: ['DRAFT', 'PUBLISHED'],
      action: 'archived',
    });
  }

  /** Restoring returns the material to DRAFT; it is published again on purpose. */
  restore(principal: Principal, id: string) {
    return this.transition(principal, id, {
      to: 'DRAFT',
      from: ['ARCHIVED'],
      action: 'restored',
    });
  }

  // --- preview -----------------------------------------------------------------------------------

  /** What a student would get, without the visibility check and without usage logs. */
  async preview(principal: Principal, id: string): Promise<PreviewDto> {
    const organizationId = this.organizationOf(principal);
    const row = await this.repository().findForAdmin(organizationId, id);
    if (!row) throw notFound();
    const view = await this.access(row, 'inline');
    return {
      accessUrl: view.accessUrl,
      content: row.material_type === 'ARTICLE' ? (row.content ?? null) : null,
      externalUrl: row.material_type === 'VIDEO_LINK' ? row.external_url : null,
      expiresAt: view.expiresAt,
    };
  }

  /** A signed URL for a stored file; nothing for the other types. */
  private async access(row: MaterialListRow, disposition: 'inline' | 'attachment') {
    if (!isFileType(row.material_type) || row.storage_key === null) {
      return { accessUrl: null, expiresAt: null };
    }
    const ttl = this.deps.config.signedUrlTtlSeconds;
    const url = await this.deps.storage.createSignedDownloadUrl(row.storage_key, ttl, {
      disposition,
      fileName: row.file_name ?? 'material',
    });
    return {
      accessUrl: url,
      expiresAt: new Date(this.now().getTime() + ttl * 1000).toISOString(),
    };
  }

  // --- sections and topics -----------------------------------------------------------------------

  async createSection(principal: Principal, body: { name: string }) {
    const organizationId = this.organizationOf(principal);
    try {
      const section = await this.repository().insertSection(
        organizationId,
        body.name,
        principal.userId,
      );
      if (!section) throw new Error('section was not created');
      await this.deps.audit.record({
        action: 'study-materials.section.created',
        outcome: 'success',
        resource: { type: 'study-material-section', id: section.id },
        tenant: { organizationId },
        metadata: { name: section.name },
      });
      return {
        id: section.id,
        name: section.name,
        sortOrder: section.sort_order,
        isActive: section.is_active,
      };
    } catch (error) {
      if (uniqueViolationConstraint(error) !== null) {
        throw AppError.conflict('A section with this name already exists.');
      }
      throw error;
    }
  }

  async createTopic(principal: Principal, body: { sectionId: string; name: string }) {
    const organizationId = this.organizationOf(principal);
    const section = await this.repository().findSection(organizationId, body.sectionId);
    if (!section?.is_active) {
      throw this.classificationError([
        { field: 'sectionId', issue: 'Choose an existing section.' },
      ]);
    }
    try {
      const topic = await this.repository().insertTopic(
        organizationId,
        body.sectionId,
        body.name,
        principal.userId,
      );
      if (!topic) throw new Error('topic was not created');
      await this.deps.audit.record({
        action: 'study-materials.topic.created',
        outcome: 'success',
        resource: { type: 'study-material-topic', id: topic.id },
        tenant: { organizationId },
        metadata: { name: topic.name, sectionId: topic.section_id },
      });
      return {
        id: topic.id,
        sectionId: topic.section_id,
        name: topic.name,
        sortOrder: topic.sort_order,
        isActive: topic.is_active,
      };
    } catch (error) {
      if (uniqueViolationConstraint(error) !== null) {
        throw AppError.conflict('A topic with this name already exists in this section.');
      }
      throw error;
    }
  }

  // --- students ----------------------------------------------------------------------------------

  private async studentScope(principal: Principal): Promise<StudentContext> {
    const student = await this.repository().findStudent(principal.userId);
    // A STUDENT-role account without a profile is inconsistent data: show nothing.
    if (!student) throw AppError.forbidden(undefined, 'no-student-profile');
    return {
      studentId: student.user_id,
      organizationId: student.organization_id,
      schoolId: student.school_id,
      categoryId: student.category_id,
      qualifiedLevelIds: await qualifiedLevelIds(this.deps.db, student.user_id),
    };
  }

  private toSummary(row: MaterialListRow): StudentSummaryDto {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      type: row.material_type,
      level: toNamed(row.exam_level_id, row.level_name),
      category: toNamed(row.category_id, row.category_name),
      section: toNamed(row.section_id, row.section_name),
      topic: toNamed(row.topic_id, row.topic_name),
      difficulty: row.difficulty,
      downloadAllowed: studentMayDownload(row.material_type, row.download_allowed),
      publishedAt: iso(row.published_at),
    };
  }

  async studentList(principal: Principal, query: StudentListQuery) {
    const scope = await this.studentScope(principal);
    const [{ rows, total }, filters] = await Promise.all([
      this.repository().listForStudent(
        scope,
        query,
        query.sort,
        query.pageSize,
        (query.page - 1) * query.pageSize,
      ),
      this.studentFilters(scope),
    ]);
    return {
      items: rows.map((row) => this.toSummary(row)),
      pagination: buildPageMeta(query, total),
      filters,
    };
  }

  /** Levels, categories, sections/topics, types and difficulties among what the student can see. */
  private async studentFilters(scope: StudentScope): Promise<StudentFiltersDto> {
    const repository = this.repository();
    const rows = await repository.availableFilters(scope);
    const unique = <T>(values: readonly (T | null)[]) => [
      ...new Set(values.filter((value): value is T => value !== null)),
    ];
    const [levels, categories, sections, topics] = await Promise.all([
      repository.namesOf(
        'exam_levels',
        scope.organizationId,
        unique(rows.map((row) => row.exam_level_id)),
      ),
      repository.namesOf(
        'student_categories',
        scope.organizationId,
        unique(rows.map((row) => row.category_id)),
      ),
      repository.namesOf(
        'study_material_sections',
        scope.organizationId,
        unique(rows.map((row) => row.section_id)),
      ),
      repository.namesOf(
        'study_material_topics',
        scope.organizationId,
        unique(rows.map((row) => row.topic_id)),
      ),
    ]);
    const topicsBySection = new Map<string, Set<string>>();
    for (const row of rows) {
      if (row.section_id && row.topic_id) {
        const set = topicsBySection.get(row.section_id) ?? new Set<string>();
        set.add(row.topic_id);
        topicsBySection.set(row.section_id, set);
      }
    }
    const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
    const types = unique(rows.map((row) => row.material_type));
    const difficulties = unique(rows.map((row) => row.difficulty));
    return {
      levels: [...levels].sort(byName),
      categories: [...categories].sort(byName),
      sections: [...sections].sort(byName).map((section) => ({
        id: section.id,
        name: section.name,
        topics: topics
          .filter((topic) => topicsBySection.get(section.id)?.has(topic.id))
          .sort(byName),
      })),
      types: MATERIAL_TYPES.filter((code) => types.includes(code)).map((code) => ({
        code,
        label: TYPE_LABELS[code],
      })),
      difficulties: DIFFICULTIES.filter((code) => difficulties.includes(code)).map((code) => ({
        code,
        label: DIFFICULTY_LABELS[code],
      })),
    };
  }

  private async visibleToStudent(scope: StudentContext, id: string) {
    const repository = this.repository();
    const row = await repository.findForStudent(scope, id);
    if (!row) throw notFound();
    // The same rule as the paged SQL, evaluated once more on the row that is opened.
    const visibility = await repository.visibilityOf(id);
    const visible = isVisibleToStudent(
      { schoolId: row.school_id, levelId: row.exam_level_id, visibility },
      {
        schoolId: scope.schoolId,
        categoryId: scope.categoryId,
        qualifiedLevelIds: new Set(scope.qualifiedLevelIds),
      },
    );
    if (!visible) throw notFound();
    return row;
  }

  async studentGet(principal: Principal, id: string): Promise<StudentDetailDto> {
    const scope = await this.studentScope(principal);
    const row = await this.visibleToStudent(scope, id);
    const view = await this.access(row, 'inline');
    await this.logUsage(scope, row.id, 'VIEW');
    const stored = isFileType(row.material_type);
    return {
      ...this.toSummary(row),
      content: row.material_type === 'ARTICLE' ? (row.content ?? null) : null,
      accessUrl: view.accessUrl,
      expiresAt: view.expiresAt,
      externalUrl: row.material_type === 'VIDEO_LINK' ? row.external_url : null,
      videoProvider: row.video_provider,
      fileName: stored ? row.file_name : null,
      contentType: stored ? row.content_type : null,
      fileSize: stored && row.size_bytes !== null ? Number(row.size_bytes) : null,
    };
  }

  async studentDownload(principal: Principal, id: string): Promise<DownloadDto> {
    const scope = await this.studentScope(principal);
    const row = await this.visibleToStudent(scope, id);
    if (!studentMayDownload(row.material_type, row.download_allowed) || row.storage_key === null) {
      await this.logUsage(scope, row.id, 'DOWNLOAD_DENIED');
      throw new AppError('STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED');
    }
    const view = await this.access(row, 'attachment');
    if (view.accessUrl === null) throw notFound();
    await this.logUsage(scope, row.id, 'DOWNLOAD');
    return {
      downloadUrl: view.accessUrl,
      fileName: row.file_name ?? 'material',
      expiresAt: view.expiresAt,
    };
  }

  /**
   * Records an open or a download attempt. Failing to log never fails the request. The address is
   * kept only as a keyed hash.
   */
  private async logUsage(
    scope: StudentContext,
    materialId: string,
    action: 'VIEW' | 'DOWNLOAD' | 'DOWNLOAD_DENIED',
  ): Promise<void> {
    try {
      const repository = this.repository();
      await repository.logAccess({
        organizationId: scope.organizationId,
        materialId,
        studentId: scope.studentId,
        action,
      });
      if (action !== 'VIEW') {
        const context = getRequestContext();
        await repository.logDownload({
          organizationId: scope.organizationId,
          materialId,
          studentId: scope.studentId,
          status: action === 'DOWNLOAD' ? 'ISSUED' : 'DENIED',
          ipHash: context?.ip ? hashIp(context.ip, this.deps.config.ipPepper) : null,
          userAgent: truncateUserAgent(context?.userAgent),
        });
      }
    } catch (error) {
      this.deps.logger.warn(
        { err: error, materialId, action },
        'study material usage was not logged',
      );
    }
  }
}
