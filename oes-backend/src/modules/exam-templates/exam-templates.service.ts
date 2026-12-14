import type { Kysely } from 'kysely';

import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import {
  ExamTemplatesRepository,
  type TemplateSummaryRow,
  type VersionDetailRow,
} from './exam-templates.repository.js';
import {
  checkAvailability,
  configurationIssues,
  DIFFICULTIES,
  type Issue,
  LEVEL_1_DEFAULT,
  NAVIGATION_MODES,
  PROGRESSION_TYPES,
  publicationIssues,
  type SectionConfig,
  TEMPLATE_LIMITS,
  TEMPLATE_TYPES,
  type TemplateConfig,
  templateTotals,
  VERSION_STATUSES,
} from './exam-templates.rules.js';
import {
  type ListTemplatesQuery,
  type TemplateActionBody,
  type TemplateConfigurationBody,
  type TemplateDto,
  type TemplateOptionsDto,
  type TemplateSummaryDto,
  type TemplateValidationDto,
  templateValidationSchema,
  type UpdateTemplateBody,
  type UsableVersionDto,
  type UsableVersionsQuery,
} from './exam-templates.schemas.js';
import type { ExamTemplateSectionRow, NewExamTemplateSectionRow } from './exam-templates.tables.js';

export interface ExamTemplatesDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
}

type TemplateRow = NonNullable<Awaited<ReturnType<ExamTemplatesRepository['findTemplate']>>>;
type VersionSummaryRow = Awaited<ReturnType<ExamTemplatesRepository['listVersions']>>[number];

const number = (value: string | null) => (value === null ? null : Number(value));
const toDetails = (issues: readonly Issue[]): ErrorDetail[] =>
  issues.map((issue) =>
    issue.field === null ? { issue: issue.message } : { field: issue.field, issue: issue.message },
  );

function sectionConfig(row: ExamTemplateSectionRow): SectionConfig {
  return {
    name: row.name,
    questionCount: row.question_count,
    topics: row.topics,
    difficultyMix:
      row.easy_count === null || row.medium_count === null || row.hard_count === null
        ? null
        : { easy: row.easy_count, medium: row.medium_count, hard: row.hard_count },
    marksPerQuestion: Number(row.marks_per_question),
    durationMinutes: row.duration_minutes,
    minimumScore: number(row.minimum_score),
  };
}

function templateConfig(
  version: VersionDetailRow,
  sections: readonly ExamTemplateSectionRow[],
): TemplateConfig {
  return {
    templateType: version.template_type,
    durationMinutes: version.duration_minutes,
    negativeMarking: {
      enabled: version.negative_marking_enabled,
      marksPerWrongAnswer: number(version.negative_marks),
    },
    passing: { overallPercentage: number(version.overall_pass_percentage) },
    progression: { type: version.progression_type, value: number(version.progression_value) },
    sections: sections.map(sectionConfig),
  };
}

function sectionRows(
  sections: TemplateConfigurationBody['sections'],
): Omit<NewExamTemplateSectionRow, 'version_id'>[] {
  return sections.map((section, index) => ({
    position: index + 1,
    name: section.name,
    question_count: section.questionCount,
    topics: JSON.stringify(section.topics),
    easy_count: section.difficultyMix?.easy ?? null,
    medium_count: section.difficultyMix?.medium ?? null,
    hard_count: section.difficultyMix?.hard ?? null,
    marks_per_question: section.marksPerQuestion,
    duration_minutes: section.durationMinutes,
    minimum_score: section.minimumScore,
  }));
}

function versionValues(body: TemplateConfigurationBody) {
  return {
    name: body.name,
    category_id: body.categoryId,
    exam_level_id: body.examLevelId,
    template_type: body.templateType,
    duration_minutes: body.durationMinutes,
    navigation_mode: body.navigationMode,
    negative_marking_enabled: body.negativeMarking.enabled,
    negative_marks: body.negativeMarking.marksPerWrongAnswer,
    overall_pass_percentage: body.passing.overallPercentage,
    progression_type: body.progression.type,
    progression_value: body.progression.value,
    // undefined = leave as is (update) / no policy (create); null clears it.
    resume_policy:
      body.resumePolicy === undefined || body.resumePolicy === null
        ? body.resumePolicy
        : JSON.stringify(body.resumePolicy),
    // Custom violation rules replace the simple policy (docs/proctoring-rules-api.md).
    proctoring_policy:
      body.violationRules !== undefined && body.violationRules !== null
        ? null
        : body.proctoringPolicy === undefined || body.proctoringPolicy === null
          ? body.proctoringPolicy
          : JSON.stringify(body.proctoringPolicy),
    violation_rules:
      body.violationRules === undefined || body.violationRules === null
        ? body.violationRules
        : JSON.stringify(body.violationRules),
    scoring_config:
      body.scoringConfig === undefined || body.scoringConfig === null
        ? body.scoringConfig
        : JSON.stringify(body.scoringConfig),
  };
}

/** JSON with sorted keys (jsonb does not keep the order the rules were sent in). */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : inner,
  );
}

/**
 * Violation rules are configured by Portal Admins only (docs/proctoring-rules-api.md). Anyone else
 * who manages templates may save the configuration with the rules left as they are.
 */
function assertMayConfigureRules(principal: Principal, current: unknown, next: unknown): void {
  if (next === undefined || principal.roles.includes('PORTAL_ADMIN')) return;
  if (canonical(current ?? null) === canonical(next ?? null)) return;
  throw new AppError('FORBIDDEN', {
    details: [
      { field: 'violationRules', issue: 'Only a Portal Admin can change violation rules.' },
    ],
  });
}

/** What the caller may do next. Decided here so screens never guess the lifecycle. */
function allowedActions(status: string, isLatest: boolean) {
  const draft = status === 'DRAFT';
  return {
    edit: draft,
    validate: draft,
    publish: draft,
    // A new version starts from the latest version once it is published (one draft at a time).
    createVersion: !draft && isLatest,
  };
}

function toSummary(
  row: TemplateSummaryRow,
  stats: { sectionCount: number; totalQuestions: number } | undefined,
): TemplateSummaryDto {
  return {
    id: row.id,
    name: row.name,
    category: { id: row.category_id, name: row.category_name, active: row.category_is_active },
    level: {
      id: row.exam_level_id,
      name: row.level_name,
      active: row.level_is_active,
      sequence: row.level_sequence,
    },
    templateType: row.template_type,
    version: row.latest_version,
    status: row.status,
    publishedVersion: row.published_version,
    sectionCount: stats?.sectionCount ?? 0,
    totalQuestions: stats?.totalQuestions ?? 0,
    durationMinutes: row.duration_minutes,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    allowedActions: allowedActions(row.status, true),
  };
}

function toDto(
  template: TemplateRow,
  version: VersionDetailRow,
  sections: readonly ExamTemplateSectionRow[],
  versions: readonly VersionSummaryRow[],
): TemplateDto {
  const config = templateConfig(version, sections);
  const stored = templateValidationSchema.safeParse(version.validation);
  return {
    id: template.id,
    versionId: version.id,
    version: version.version_number,
    status: version.status,
    latestVersion: template.latest_version,
    publishedVersion: template.published_version,
    name: version.name,
    categoryId: version.category_id,
    category: {
      id: version.category_id,
      name: version.category_name,
      active: version.category_is_active,
    },
    examLevelId: version.exam_level_id,
    level: {
      id: version.exam_level_id,
      name: version.level_name,
      active: version.level_is_active,
      sequence: version.level_sequence,
    },
    templateType: version.template_type,
    durationMinutes: version.duration_minutes,
    navigationMode: version.navigation_mode,
    negativeMarking: config.negativeMarking,
    passing: config.passing,
    progression: config.progression,
    resumePolicy: version.resume_policy,
    proctoringPolicy: version.proctoring_policy,
    violationRules: version.violation_rules,
    scoringConfig: version.scoring_config,
    sections: sections.map((row) => ({
      id: row.id,
      position: row.position,
      ...sectionConfig(row),
      topics: [...row.topics],
    })),
    ...templateTotals(config.sections),
    validation: stored.success ? stored.data : null,
    publishedAt: version.published_at?.toISOString() ?? null,
    createdAt: version.created_at.toISOString(),
    updatedAt: version.updated_at.toISOString(),
    versions: versions.map((row) => ({
      versionId: row.id,
      version: row.version_number,
      status: row.status,
      publishedAt: row.published_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      examCount: Number(row.exam_count ?? 0),
    })),
    allowedActions: allowedActions(
      version.status,
      version.version_number === template.latest_version,
    ),
  };
}

const STALE =
  'This template was changed by someone else. Reload it to see the latest configuration.';

/**
 * Exam templates for Portal Admins (ADR 0020). A template has numbered versions; only the DRAFT
 * version is edited, publishing needs a successful question bank check, and a PUBLISHED version
 * is never changed again: changes go into a new version.
 */
export class ExamTemplatesService {
  constructor(private readonly deps: ExamTemplatesDeps) {}

  private organizationOf(principal: Principal): string {
    return requireTenant(principal).organizationId;
  }

  /** Published, actual versions an exam of this category and level may follow. */
  async usableVersions(
    principal: Principal,
    query: UsableVersionsQuery,
  ): Promise<UsableVersionDto[]> {
    const repository = new ExamTemplatesRepository(this.deps.db);
    const rows = await repository.usableVersions(
      this.organizationOf(principal),
      query.categoryId,
      query.examLevelId,
    );
    const stats = await repository.sectionStats(rows.map((row) => row.id));
    return rows.map((row) => ({
      versionId: row.id,
      templateId: row.template_id,
      version: row.version_number,
      name: row.name,
      durationMinutes: row.duration_minutes,
      sectionCount: stats.get(row.id)?.sectionCount ?? 0,
      totalQuestions: stats.get(row.id)?.totalQuestions ?? 0,
      publishedAt: row.published_at?.toISOString() ?? null,
      examCount: Number(row.exam_count ?? 0),
    }));
  }

  async options(principal: Principal): Promise<TemplateOptionsDto> {
    const organizationId = this.organizationOf(principal);
    const repository = new ExamTemplatesRepository(this.deps.db);
    const [categories, levels, topics] = await Promise.all([
      repository.activeCategories(organizationId),
      repository.activeLevels(organizationId),
      repository.questionTopics(organizationId),
    ]);
    return {
      categories,
      levels,
      templateTypes: [...TEMPLATE_TYPES],
      navigationModes: [...NAVIGATION_MODES],
      statuses: [...VERSION_STATUSES],
      progressionTypes: [...PROGRESSION_TYPES],
      difficulties: [...DIFFICULTIES],
      topics,
      defaults: levels
        .filter((level) => level.sequence === LEVEL_1_DEFAULT.levelSequence)
        .map((level) => ({
          examLevelId: level.id,
          sectionCount: LEVEL_1_DEFAULT.sectionCount,
          questionsPerSection: LEVEL_1_DEFAULT.questionsPerSection,
        })),
      limits: {
        name: TEMPLATE_LIMITS.name,
        sectionName: TEMPLATE_LIMITS.sectionName,
        maxSections: TEMPLATE_LIMITS.maxSections,
        maxQuestionsPerSection: TEMPLATE_LIMITS.maxQuestionsPerSection,
        maxTopicsPerSection: TEMPLATE_LIMITS.maxTopicsPerSection,
        topicName: TEMPLATE_LIMITS.topicName,
        maxDurationMinutes: TEMPLATE_LIMITS.maxDurationMinutes,
        maxMarksPerQuestion: TEMPLATE_LIMITS.maxMarksPerQuestion,
      },
    };
  }

  async list(principal: Principal, query: ListTemplatesQuery) {
    const repository = new ExamTemplatesRepository(this.deps.db);
    const { rows, total } = await repository.list(
      this.organizationOf(principal),
      query,
      query.sort,
      toLimitOffset(query),
    );
    const stats = await repository.sectionStats(rows.map((row) => row.version_id));
    return {
      items: rows.map((row) => toSummary(row, stats.get(row.version_id))),
      pagination: buildPageMeta(query, total),
    };
  }

  private async read(
    repository: ExamTemplatesRepository,
    organizationId: string,
    id: string,
    versionNumber?: number,
  ): Promise<TemplateDto> {
    const template = await repository.findTemplate(organizationId, id);
    if (!template) throw AppError.notFound('exam template');
    const version = await repository.findVersion(id, versionNumber ?? template.latest_version);
    if (!version) throw AppError.notFound('exam template version');
    const [sections, versions] = await Promise.all([
      repository.sections(version.id),
      repository.listVersions(id),
    ]);
    return toDto(template, version, sections, versions);
  }

  get(principal: Principal, id: string, versionNumber?: number): Promise<TemplateDto> {
    return this.read(
      new ExamTemplatesRepository(this.deps.db),
      this.organizationOf(principal),
      id,
      versionNumber,
    );
  }

  /** Field-level rules of a configuration: known category and level, consistent numbers. */
  private async assertSavable(
    repository: ExamTemplatesRepository,
    organizationId: string,
    body: TemplateConfigurationBody,
  ): Promise<void> {
    const details: ErrorDetail[] = [];
    const [category, level] = await Promise.all([
      repository.findCategory(organizationId, body.categoryId),
      repository.findLevel(organizationId, body.examLevelId),
    ]);
    if (!category) details.push({ field: 'categoryId', issue: 'is not a known category' });
    if (!level) details.push({ field: 'examLevelId', issue: 'is not a known exam level' });
    details.push(...toDetails(configurationIssues(body)));
    if (details.length > 0) throw AppError.validation(details);
  }

  /** Creates the template with its DRAFT version 1. */
  async create(principal: Principal, body: TemplateConfigurationBody): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    const created = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamTemplatesRepository(trx);
      await this.assertSavable(repository, organizationId, body);
      assertMayConfigureRules(principal, null, body.violationRules);
      const templateId = await repository.insertTemplate(organizationId, principal.userId);
      const versionId = await repository.insertVersion({
        ...versionValues(body),
        organization_id: organizationId,
        template_id: templateId,
        version_number: 1,
        validation: null,
        validated_at: null,
        published_at: null,
        published_by: null,
        created_by: principal.userId,
        updated_by: principal.userId,
      });
      await repository.replaceSections(versionId, sectionRows(body.sections));
      return this.read(repository, organizationId, templateId);
    });
    await this.deps.audit.record({
      action: 'exam-templates.template.created',
      outcome: 'success',
      resource: { type: 'exam-template', id: created.id },
      metadata: { templateType: created.templateType, categoryId: created.categoryId },
    });
    return created;
  }

  /**
   * Locks the template and returns its DRAFT version. A stale `expectedUpdatedAt` and a
   * published (locked) latest version are both 409s, so the screen reloads the server state.
   */
  private async lockDraft(
    repository: ExamTemplatesRepository,
    organizationId: string,
    id: string,
    expectedUpdatedAt: string,
  ) {
    const template = await repository.lockTemplate(organizationId, id);
    if (!template) throw AppError.notFound('exam template');
    const version = await repository.findVersion(id, template.latest_version);
    if (!version) throw AppError.notFound('exam template version');
    if (version.status !== 'DRAFT') throw new AppError('EXAM_TEMPLATE_LOCKED');
    if (new Date(expectedUpdatedAt).getTime() !== version.updated_at.getTime()) {
      throw AppError.conflict(STALE);
    }
    return { template, version };
  }

  /** Replaces the configuration of the DRAFT version. Any earlier validation is discarded. */
  async update(principal: Principal, id: string, body: UpdateTemplateBody): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    const { expectedUpdatedAt, ...configuration } = body;
    const updated = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamTemplatesRepository(trx);
      const { version } = await this.lockDraft(repository, organizationId, id, expectedUpdatedAt);
      await this.assertSavable(repository, organizationId, configuration);
      assertMayConfigureRules(principal, version.violation_rules, configuration.violationRules);
      await repository.updateVersion(version.id, {
        ...versionValues(configuration),
        validation: null,
        validated_at: null,
        updated_by: principal.userId,
      });
      await repository.replaceSections(version.id, sectionRows(configuration.sections));
      await repository.updateTemplate(id, { updated_by: principal.userId });
      return this.read(repository, organizationId, id);
    });
    await this.deps.audit.record({
      action: 'exam-templates.template.updated',
      outcome: 'success',
      resource: { type: 'exam-template', id },
      metadata: {
        version: updated.version,
        ...(configuration.resumePolicy === undefined
          ? {}
          : { resumePolicy: JSON.stringify(configuration.resumePolicy) }),
        ...(configuration.proctoringPolicy === undefined
          ? {}
          : { proctoringPolicy: JSON.stringify(configuration.proctoringPolicy) }),
        ...(configuration.violationRules === undefined
          ? {}
          : { violationRules: JSON.stringify(configuration.violationRules) }),
        ...(configuration.scoringConfig === undefined
          ? {}
          : { scoringConfig: JSON.stringify(configuration.scoringConfig) }),
      },
    });
    return updated;
  }

  /** Checks the saved configuration and the question bank. Reads only; the caller stores it. */
  private async runValidation(
    repository: ExamTemplatesRepository,
    organizationId: string,
    version: VersionDetailRow,
  ): Promise<TemplateValidationDto> {
    const sections = await repository.sections(version.id);
    const config = templateConfig(version, sections);
    const errors: Issue[] = [...configurationIssues(config), ...publicationIssues(config)];
    if (!version.category_is_active) {
      errors.push({
        field: 'categoryId',
        message: `The category "${version.category_name}" is inactive. Choose an active category.`,
      });
    }
    if (!version.level_is_active) {
      errors.push({
        field: 'examLevelId',
        message: `The level "${version.level_name}" is inactive. Choose an active level.`,
      });
    }
    const pools = await repository.questionPools(
      organizationId,
      version.category_id,
      version.exam_level_id,
    );
    const availability = checkAvailability(config.sections, pools);
    errors.push(...availability.errors);
    const publishable =
      errors.length === 0 && availability.sections.every((section) => section.missingCount === 0);
    return {
      status: publishable ? 'PASSED' : 'FAILED',
      publishable,
      validatedAt: new Date().toISOString(),
      sections: availability.sections,
      errors,
    };
  }

  private async storeValidation(
    repository: ExamTemplatesRepository,
    versionId: string,
    validation: TemplateValidationDto,
    userId: string,
  ): Promise<void> {
    await repository.updateVersion(versionId, {
      validation: JSON.stringify(validation),
      validated_at: new Date(validation.validatedAt),
      updated_by: userId,
    });
  }

  /** Runs the question bank check on the DRAFT version and stores the result with it. */
  async validate(principal: Principal, id: string, body: TemplateActionBody): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    const validated = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamTemplatesRepository(trx);
      const { version } = await this.lockDraft(
        repository,
        organizationId,
        id,
        body.expectedUpdatedAt,
      );
      const validation = await this.runValidation(repository, organizationId, version);
      await this.storeValidation(repository, version.id, validation, principal.userId);
      return this.read(repository, organizationId, id);
    });
    await this.deps.audit.record({
      action: 'exam-templates.template.validated',
      outcome: 'success',
      resource: { type: 'exam-template', id },
      metadata: { version: validated.version, status: validated.validation?.status ?? null },
    });
    return validated;
  }

  /**
   * Publishes the DRAFT version. The question bank check always runs again here, inside the
   * transaction: an earlier result (or the browser's word) is never trusted. A failed check is
   * stored, so the screen can show it, and answered with 422.
   */
  async publish(principal: Principal, id: string, body: TemplateActionBody): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamTemplatesRepository(trx);
      const { version } = await this.lockDraft(
        repository,
        organizationId,
        id,
        body.expectedUpdatedAt,
      );
      const validation = await this.runValidation(repository, organizationId, version);
      await this.storeValidation(repository, version.id, validation, principal.userId);
      if (!validation.publishable) return { published: null, validation };
      const now = new Date();
      await repository.updateVersion(version.id, {
        status: 'PUBLISHED',
        published_at: now,
        published_by: principal.userId,
        updated_by: principal.userId,
      });
      await repository.updateTemplate(id, {
        published_version: version.version_number,
        updated_by: principal.userId,
      });
      return { published: await this.read(repository, organizationId, id), validation };
    });

    if (outcome.published === null) {
      const { validation } = outcome;
      await this.deps.audit.record({
        action: 'exam-templates.template.publish-refused',
        outcome: 'failure',
        resource: { type: 'exam-template', id },
      });
      throw new AppError('EXAM_TEMPLATE_NOT_PUBLISHABLE', {
        details: [
          ...toDetails(validation.errors),
          ...validation.sections
            .filter((section) => section.missingCount > 0)
            .map((section) => ({
              field: `sections.${String(section.position - 1)}.questionCount`,
              issue: `Section "${section.name}" needs ${String(section.requiredCount)} approved questions; ${String(section.missingCount)} are missing.`,
            })),
        ],
      });
    }
    await this.deps.audit.record({
      action: 'exam-templates.template.published',
      outcome: 'success',
      resource: { type: 'exam-template', id },
      metadata: { version: outcome.published.version },
    });
    return outcome.published;
  }

  /**
   * Starts the next version as a DRAFT copy of the latest PUBLISHED version. The published
   * version is not touched. Refused (409) while a draft already exists.
   */
  async createVersion(principal: Principal, id: string): Promise<TemplateDto> {
    const organizationId = this.organizationOf(principal);
    let created: TemplateDto;
    try {
      created = await withTransaction(this.deps.db, async (trx) => {
        const repository = new ExamTemplatesRepository(trx);
        const template = await repository.lockTemplate(organizationId, id);
        if (!template) throw AppError.notFound('exam template');
        const source = await repository.findVersion(id, template.latest_version);
        if (!source) throw AppError.notFound('exam template version');
        if (source.status !== 'PUBLISHED') throw this.draftExists();
        const sections = await repository.sections(source.id);
        const next = template.latest_version + 1;
        const versionId = await repository.insertVersion({
          organization_id: organizationId,
          template_id: id,
          version_number: next,
          name: source.name,
          category_id: source.category_id,
          exam_level_id: source.exam_level_id,
          template_type: source.template_type,
          duration_minutes: source.duration_minutes,
          navigation_mode: source.navigation_mode,
          negative_marking_enabled: source.negative_marking_enabled,
          negative_marks: source.negative_marks,
          overall_pass_percentage: source.overall_pass_percentage,
          progression_type: source.progression_type,
          progression_value: source.progression_value,
          resume_policy:
            source.resume_policy === null ? null : JSON.stringify(source.resume_policy),
          proctoring_policy:
            source.proctoring_policy === null ? null : JSON.stringify(source.proctoring_policy),
          violation_rules:
            source.violation_rules === null ? null : JSON.stringify(source.violation_rules),
          scoring_config:
            source.scoring_config === null ? null : JSON.stringify(source.scoring_config),
          validation: null,
          validated_at: null,
          published_at: null,
          published_by: null,
          created_by: principal.userId,
          updated_by: principal.userId,
        });
        await repository.replaceSections(
          versionId,
          sections.map((row) => ({
            position: row.position,
            name: row.name,
            question_count: row.question_count,
            topics: JSON.stringify(row.topics),
            easy_count: row.easy_count,
            medium_count: row.medium_count,
            hard_count: row.hard_count,
            marks_per_question: row.marks_per_question,
            duration_minutes: row.duration_minutes,
            minimum_score: row.minimum_score,
          })),
        );
        await repository.updateTemplate(id, {
          latest_version: next,
          updated_by: principal.userId,
        });
        return this.read(repository, organizationId, id);
      });
    } catch (error) {
      if (uniqueViolationConstraint(error) === 'uq_exam_template_versions_one_draft') {
        throw this.draftExists();
      }
      throw error;
    }
    await this.deps.audit.record({
      action: 'exam-templates.version.created',
      outcome: 'success',
      resource: { type: 'exam-template', id },
      metadata: { version: created.version },
    });
    return created;
  }

  private draftExists(): AppError {
    return AppError.conflict(
      'This template already has a draft version. Edit or publish it before starting another.',
    );
  }
}
