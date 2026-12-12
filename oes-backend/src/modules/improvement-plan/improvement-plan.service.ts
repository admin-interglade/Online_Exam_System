import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { AuditInput, Auditor } from '../../observability/audit/audit-service.js';
import {
  countPracticePool,
  type PracticePoolFilter,
  practiceSecondsPerQuestion,
  PracticeTestsService,
} from '../practice-tests/index.js';
import { NotificationPublisher } from '../student-notifications/index.js';
import {
  materialTaxonomy,
  type VisibleMaterial,
  visibleMaterialsByIds,
  visibleMaterialsForStudent,
} from '../study-materials/index.js';
import {
  DEFAULT_IMPROVEMENT_PLAN_CONFIG,
  IMPROVEMENT_PLAN_CONFIG_SETTING,
  type ImprovementPlanConfig,
} from '../system-settings/index.js';

import {
  defaultRecommendationStrategy,
  type MaterialCandidate,
  type RecommendationStrategy,
  topicOrder,
} from './improvement-plan.recommendation.js';
import {
  type ActivityRow,
  type AttemptFacts,
  ImprovementPlanRepository,
  type MaterialRow,
  type NewTest,
  type PlanRow,
  type PlanSource,
  type ProgressRow,
  type StudentRow,
  type TestRow,
  type TopicRow,
} from './improvement-plan.repository.js';
import {
  autoRefreshDue,
  buildPlanTopics,
  choosePool,
  crossedMilestone,
  durationMinutesFor,
  evaluateActivity,
  hasNewActivity,
  headlineFor,
  matchTaxonomy,
  materialState,
  MILESTONE_MESSAGES,
  normalizeName,
  NOTIFICATION_LINK,
  NOTIFICATION_MESSAGE,
  NOTIFICATION_TITLE,
  type OverallProgress,
  overallProgress,
  percentageOf,
  practiceTitle,
  questionCountFor,
  reRankTopic,
  resolveImprovementConfig,
  summarizePractice,
  topicProgress,
  type UnavailableReason,
  unavailableReason,
} from './improvement-plan.rules.js';
import type {
  ActivityBody,
  GenerateResult,
  MaterialRecommendation,
  MaterialsQuery,
  PlanSummary,
  PlanView,
  PracticeRecommendation,
  ProgressView,
  TopicView,
} from './improvement-plan.schemas.js';
import type { PracticeScope, TestDifficulty } from './improvement-plan.tables.js';

/**
 * The personalised improvement plan (docs/improvement-plan-api.md). Generation is internal: it
 * runs for every published NOT_QUALIFIED Level 1 result (after publication, after a
 * re-evaluation, in the sweep) and is idempotent per (student, source attempt). Students only
 * read their own plan, record activity on its materials and start its practice tests (which run
 * on the practice engine). Progress is computed on the server from stored activity and from
 * evaluated practice attempts, never from page visits.
 */

const SYSTEM_ACTOR = { type: 'system' as const, id: null };
const BATCH = 200;
const MAX_VIEW_ITEMS = 6;

export interface ImprovementPlanDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly settings: TenantSettingsProvider;
  readonly timeZone: string;
  readonly publicOrganizationId?: string | null;
  readonly logger?: {
    error(object: unknown, message: string): void;
    warn?(object: unknown, message: string): void;
  };
  readonly now?: () => Date;
  readonly strategy?: RecommendationStrategy;
}

export type GenerateOutcome =
  | { readonly kind: 'CREATED' | 'EXISTING'; readonly planId: string }
  | { readonly kind: 'UNAVAILABLE'; readonly reason: UnavailableReason };

interface PlanState {
  plan: PlanRow;
  config: ImprovementPlanConfig;
  topics: TopicRow[];
  materials: MaterialRow[];
  visible: Map<string, VisibleMaterial>;
  activities: Map<string, ActivityRow>;
  tests: TestRow[];
  progress: ProgressRow[];
}

interface Analysis {
  topicViews: TopicView[];
  overall: OverallProgress;
  materialsViewed: number;
  materialsCompleted: number;
  materialsTotal: number;
  testsCompleted: number;
  testsTotal: number;
}

const DONE = new Set(['COMPLETED', 'REPLACED']);

/** The plan's own configuration: what it was generated with, over the defaults. */
export function configOfPlan(plan: Pick<PlanRow, 'config_snapshot'>): ImprovementPlanConfig {
  return {
    ...DEFAULT_IMPROVEMENT_PLAN_CONFIG,
    ...(plan.config_snapshot as Partial<ImprovementPlanConfig>),
  };
}

export class ImprovementPlanService {
  private readonly strategy: RecommendationStrategy;

  constructor(private readonly deps: ImprovementPlanDeps) {
    this.strategy = deps.strategy ?? defaultRecommendationStrategy;
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository(db: DbExecutor = this.deps.db) {
    return new ImprovementPlanRepository(db);
  }

  private async record(event: AuditInput): Promise<void> {
    try {
      await this.deps.audit.record(event);
    } catch (error) {
      this.deps.logger?.error({ err: error }, 'improvement plan audit failed');
    }
  }

  private audit(
    action: 'generated' | 'refreshed' | 'superseded' | 'cancelled' | 'completed',
    planId: string,
    metadata: Record<string, unknown> = {},
  ) {
    return this.record({
      action: `improvement-plan.plan.${action}`,
      outcome: 'success',
      actor: SYSTEM_ACTOR,
      resource: { type: 'improvement-plan', id: planId },
      metadata,
    });
  }

  // ==========================================================================================
  // Generation (internal)
  // ==========================================================================================

  private async configFor(
    student: Pick<StudentRow, 'organization_id' | 'school_id'>,
    examLevelId: string,
  ): Promise<ImprovementPlanConfig> {
    const stored = await this.deps.settings.get(
      { organizationId: student.organization_id, schoolId: student.school_id },
      IMPROVEMENT_PLAN_CONFIG_SETTING.key,
      IMPROVEMENT_PLAN_CONFIG_SETTING.schema,
    );
    return resolveImprovementConfig(stored, examLevelId);
  }

  /** Materials of the topic (or its section) this student may see, fit for the plan's level. */
  private async candidatesFor(
    studentId: string,
    topic: Pick<TopicRow, 'topic_id' | 'section_id'>,
    context: { levelId: string; categoryId: string | null; taken: ReadonlySet<string> },
  ): Promise<MaterialCandidate[]> {
    const filter = topic.topic_id
      ? { topicId: topic.topic_id }
      : topic.section_id
        ? { sectionId: topic.section_id }
        : null;
    if (!filter) return [];
    const found = await visibleMaterialsForStudent(this.deps.db, studentId, filter);
    return found
      .filter(
        (item) =>
          !context.taken.has(item.id) &&
          (item.levelId === null || item.levelId === context.levelId) &&
          (item.categoryId === null || item.categoryId === context.categoryId),
      )
      .map((item) => ({
        materialId: item.id,
        title: item.title,
        difficulty: item.difficulty,
        publishedAt: item.publishedAt,
      }));
  }

  /** The tests to add for one topic: the pool, size and title of each wanted difficulty. */
  private async planTests(
    executor: DbExecutor,
    context: {
      organizationId: string;
      categoryId: string | null;
      evaluationId: string | undefined;
      config: ImprovementPlanConfig;
      secondsPerQuestion: number;
      taxonomyTopicNames: ReadonlyMap<string, string[]>;
    },
    topic: TopicRow,
    difficulties: readonly TestDifficulty[],
    firstPriority: number,
  ): Promise<NewTest[]> {
    const { categoryId } = context;
    if (!categoryId || difficulties.length === 0) return [];
    const repository = this.repository(executor);
    const sectionTopics = new Set<string>(
      context.taxonomyTopicNames.get(normalizeName(topic.section_name)) ?? [],
    );
    if (context.evaluationId) {
      for (const name of await repository.sectionTopicNames(
        context.evaluationId,
        topic.section_name,
      )) {
        sectionTopics.add(name);
      }
    }
    const filters: Partial<Record<PracticeScope, PracticePoolFilter>> = {
      ...(topic.is_section_level ? {} : { TOPIC: { topics: [topic.topic_name] } }),
      SECTION: { topics: [...sectionTopics], subject: topic.section_name },
      CATEGORY: {},
    };
    const scopes: PracticeScope[] = topic.is_section_level
      ? ['SECTION', 'CATEGORY']
      : ['TOPIC', 'SECTION', 'CATEGORY'];
    const counts: Partial<Record<PracticeScope, Awaited<ReturnType<typeof countPracticePool>>>> =
      {};
    for (const scope of scopes) {
      const filter = filters[scope];
      if (!filter) continue;
      // A section with no topic names and no subject cannot be told apart from the category.
      if (scope === 'SECTION' && (filter.topics?.length ?? 0) === 0 && !filter.subject) continue;
      counts[scope] = await countPracticePool(executor, context.organizationId, categoryId, filter);
    }
    const primary: PracticeScope = scopes[0] ?? 'CATEGORY';
    const tests: NewTest[] = [];
    let priority = firstPriority;
    for (const difficulty of difficulties) {
      const choice = choosePool(
        counts,
        difficulty,
        context.config.minimumPracticeQuestions,
        scopes,
      );
      if (!choice) continue;
      const base = filters[choice.scope] ?? {};
      const questionCount = questionCountFor(choice.available);
      tests.push({
        planId: '',
        topicRowId: topic.id,
        title: practiceTitle({
          topicName: topic.topic_name,
          sectionName: topic.section_name,
          difficulty,
          scope: choice.scope,
          primaryScope: primary,
        }),
        difficulty,
        scope: choice.scope,
        poolFilter: {
          ...(base.topics ? { topics: [...base.topics] } : {}),
          ...(base.subject ? { subject: base.subject } : {}),
          difficulty: choice.difficultyFilter,
        },
        questionCount,
        durationMinutes: durationMinutesFor(questionCount, context.secondsPerQuestion),
        recommendationPriority: priority,
      });
      priority += 1;
    }
    return tests;
  }

  private async taxonomyTopicNames(organizationId: string) {
    const taxonomy = await materialTaxonomy(this.deps.db, organizationId);
    const names = new Map<string, string[]>();
    for (const section of taxonomy.sections) {
      names.set(
        normalizeName(section.name),
        taxonomy.topics.filter((topic) => topic.sectionId === section.id).map((item) => item.name),
      );
    }
    return { taxonomy, names };
  }

  /**
   * `generateImprovementPlan(attemptId)`: the plan of one published, NOT_QUALIFIED Level 1
   * result. Idempotent: a repeat returns the stored plan and changes nothing.
   */
  async generateImprovementPlan(attemptId: string): Promise<GenerateOutcome> {
    const [source] = await this.repository().sources({ attemptId });
    if (!source) {
      return { kind: 'UNAVAILABLE', reason: await this.reasonFor(attemptId) };
    }
    return this.generateFromSource(source);
  }

  private async reasonFor(attemptId: string): Promise<UnavailableReason> {
    const repository = this.repository();
    const owner = await this.deps.db
      .selectFrom('exam_attempts')
      .select('student_id')
      .where('id', '=', attemptId)
      .executeTakeFirst();
    if (!owner) return 'NO_RESULT';
    return this.reasonForStudent(owner.student_id, repository, attemptId);
  }

  private async reasonForStudent(
    studentId: string,
    repository: ImprovementPlanRepository,
    attemptId?: string,
  ): Promise<UnavailableReason> {
    const facts: AttemptFacts[] = await repository.attemptFacts(studentId, attemptId);
    return unavailableReason(
      facts.map((fact) => ({
        levelSequence: fact.level_sequence,
        resultStatus: fact.result_status,
        qualificationStatus: fact.qualification_status,
      })),
    );
  }

  private async generateFromSource(source: PlanSource): Promise<GenerateOutcome> {
    const reader = this.repository();
    const existing = await reader.planByAttempt(source.student_id, source.attempt_id);
    if (existing) {
      if (existing.status === 'CANCELLED') {
        await this.reactivate(existing);
      }
      return { kind: 'EXISTING', planId: existing.id };
    }
    if (
      await reader.hasLaterQualification(
        source.student_id,
        source.exam_level_id,
        source.attempt_id,
        source.published_at,
      )
    ) {
      return { kind: 'UNAVAILABLE', reason: 'QUALIFIED' };
    }
    const student = await reader.student(source.student_id);
    if (!student) return { kind: 'UNAVAILABLE', reason: 'NO_RESULT' };

    const config = await this.configFor(student, source.exam_level_id);
    const sections = (await reader.sectionScores(source.evaluation_id)).map((row) => ({
      name: row.name,
      percentage: percentageOf(Number(row.percentage), 100),
    }));
    const topicScores = (await reader.topicScores(source.evaluation_id)).map((row) => ({
      sectionName: row.section_name,
      topicName: row.topic_name,
      percentage: percentageOf(Number(row.earned), Number(row.total)),
    }));
    const built = buildPlanTopics(sections, topicScores, config);
    const { taxonomy, names: taxonomyNames } = await this.taxonomyTopicNames(
      source.organization_id,
    );
    const matches = built.topics.map((draft) => ({ draft, match: matchTaxonomy(draft, taxonomy) }));
    const unmapped = matches
      .filter((item) => !item.match.mapped)
      .map((item) => item.draft.topicName);
    if (unmapped.length > 0) {
      this.deps.logger?.warn?.(
        { attemptId: source.attempt_id, unmapped },
        'improvement plan topics without a study material topic or section',
      );
    }

    const categoryId = student.category_id ?? source.student_category_id;
    const secondsPerQuestion = categoryId
      ? await practiceSecondsPerQuestion(this.deps.db, source.organization_id, categoryId)
      : 15;
    const taken = new Set<string>();

    // The candidates are read before the transaction: the library is read-mostly, and a material
    // that changed in between is re-checked on every read of the plan.
    const candidatesByKey = new Map<string, MaterialCandidate[]>();
    for (const { draft, match } of matches) {
      const candidates = await this.candidatesFor(
        source.student_id,
        { topic_id: match.topicId, section_id: match.sectionId },
        { levelId: source.exam_level_id, categoryId: student.category_id, taken },
      );
      candidatesByKey.set(draft.key, candidates);
    }

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      await repository.lockStudent(source.student_id);
      const again = await repository.planByAttempt(source.student_id, source.attempt_id);
      if (again) return { kind: 'EXISTING' as const, planId: again.id, superseded: [] as string[] };

      const superseded = await repository.supersedeActive(
        source.student_id,
        source.exam_level_id,
        'A newer result created a new plan for you.',
      );
      const version = await repository.planVersion(source.student_id, source.exam_level_id);
      const planId = await repository.insertPlan({
        organizationId: source.organization_id,
        studentId: source.student_id,
        sourceAttemptId: source.attempt_id,
        sourceExamId: source.exam_id,
        examLevelId: source.exam_level_id,
        planVersion: version,
        overallScore: percentageOf(Number(source.percentage), 100),
        targetScore: config.targetScorePercentage,
        strengths: built.strengths,
        configSnapshot: { ...config, strategy: this.strategy.name },
        sourcePublishedAt: source.published_at,
      });
      if (!planId) {
        const raced = await repository.planByAttempt(source.student_id, source.attempt_id);
        return { kind: 'EXISTING' as const, planId: raced?.id ?? '', superseded };
      }

      const topicRows = await repository.insertTopics(
        matches.map(({ draft, match }, index) => ({
          planId,
          sourceKey: draft.key,
          sectionId: match.sectionId,
          topicId: match.topicId,
          sectionName: draft.sectionName,
          topicName: draft.topicName,
          isSectionLevel: draft.isSectionLevel,
          previousScore: draft.previousScore,
          priority: draft.priority,
          sortOrder: index,
        })),
      );
      const byKey = new Map(topicRows.map((row) => [row.source_key, row]));

      const picks = this.strategy.recommendMaterials(
        topicRows.map((row) => ({
          topicKey: row.source_key,
          topicName: row.topic_name,
          priority: row.priority,
          previousScore: Number(row.previous_score),
          candidates: candidatesByKey.get(row.source_key) ?? [],
          existing: [],
          maxMaterialsPerTopic: config.maxMaterialsPerTopic,
        })),
        1,
      );
      const savedMaterials = await repository.insertMaterials(
        picks.flatMap((pick) => {
          const topic = byKey.get(pick.topicKey);
          return topic
            ? [
                {
                  planId,
                  topicRowId: topic.id,
                  materialId: pick.materialId,
                  priority: pick.priority,
                  reason: pick.reason,
                },
              ]
            : [];
        }),
      );

      let testPriority = 1;
      let savedTests = 0;
      for (const topic of [...topicRows].sort(topicOrder2)) {
        const wanted = this.strategy.desiredPracticeTests({
          topicKey: topic.source_key,
          priority: topic.priority,
          tests: [],
        });
        const planned = await this.planTests(
          trx,
          {
            organizationId: source.organization_id,
            categoryId,
            evaluationId: source.evaluation_id,
            config,
            secondsPerQuestion,
            taxonomyTopicNames: taxonomyNames,
          },
          topic,
          wanted,
          testPriority,
        );
        for (const test of planned) {
          const id = await repository.insertTest({ ...test, planId });
          if (id) {
            savedTests += 1;
            testPriority += 1;
          }
        }
      }
      await repository.insertSnapshot(planId, 1, {
        topics: topicRows.map((row) => ({
          topic: row.topic_name,
          section: row.section_name,
          priority: row.priority,
          previousScore: Number(row.previous_score),
        })),
        materials: picks.map((pick) => ({ materialId: pick.materialId, priority: pick.priority })),
        practiceTests: savedTests,
      });
      return {
        kind: 'CREATED' as const,
        planId,
        superseded,
        counts: { topics: topicRows.length, materials: savedMaterials, practiceTests: savedTests },
      };
    });

    for (const id of outcome.superseded) await this.audit('superseded', id, { by: outcome.planId });
    if (outcome.kind === 'CREATED') {
      await this.audit('generated', outcome.planId, {
        ...outcome.counts,
        version: undefined,
        unmappedTopics: unmapped.length,
      });
      await this.notifyReady(outcome.planId);
    }
    return { kind: outcome.kind, planId: outcome.planId };
  }

  private async reactivate(plan: PlanRow): Promise<void> {
    if (await this.repository().reactivate(plan.id)) {
      await this.record({
        action: 'improvement-plan.plan.generated',
        outcome: 'success',
        actor: SYSTEM_ACTOR,
        resource: { type: 'improvement-plan', id: plan.id },
        metadata: { reactivated: true },
      });
    }
  }

  // --- hooks (called by exam-evaluation) -----------------------------------------------------------

  /** After results publication: a plan for every published NOT_QUALIFIED Level 1 result. */
  async processExamResults(examId: string): Promise<{ created: number }> {
    const repository = this.repository();
    let created = 0;
    let after: string | undefined;
    for (;;) {
      const batch = await repository.sources({
        examId,
        limit: BATCH,
        ...(after ? { afterAttemptId: after } : {}),
      });
      for (const source of batch) {
        after = source.attempt_id;
        try {
          const outcome = await this.generateFromSource(source);
          if (outcome.kind === 'CREATED') created += 1;
        } catch (error) {
          // The sweep finds it again: one student's failure never blocks the rest.
          this.deps.logger?.error(
            { err: error, attemptId: source.attempt_id },
            'improvement plan was not generated',
          );
        }
      }
      if (batch.length < BATCH) break;
    }
    await this.closeStale({ examId });
    return { created };
  }

  /** After a re-evaluation: qualified = the plan is cancelled; not qualified = generate. */
  async reconcileAttempt(attemptId: string): Promise<void> {
    await this.closeStale({ attemptId });
    const [source] = await this.repository().sources({ attemptId });
    if (source) await this.generateFromSource(source);
  }

  /** After a ranking run: qualification is final now. */
  async reconcileExam(examId: string): Promise<void> {
    await this.processExamResults(examId);
  }

  /** Cancels plans whose result became QUALIFIED; closes plans of students who qualified later. */
  private async closeStale(filter: { attemptId?: string; examId?: string }): Promise<number> {
    const repository = this.repository();
    const cancelled = await repository.cancelQualified(filter);
    for (const id of cancelled) await this.audit('cancelled', id, { reason: 'qualified' });
    const superseded = await repository.supersedeByLaterQualification({});
    for (const id of superseded) await this.audit('superseded', id, { reason: 'qualified later' });
    return cancelled.length + superseded.length;
  }

  /**
   * The background sweep: plans that are still missing, stale plans, notifications that were
   * not sent, and practice progress that was not counted yet.
   */
  async processPending(): Promise<{ processed: number }> {
    const repository = this.repository();
    let processed = 0;
    const sources = await repository.sources({ missingPlan: true, limit: BATCH });
    for (const source of sources) {
      try {
        const outcome = await this.generateFromSource(source);
        if (outcome.kind === 'CREATED') processed += 1;
      } catch (error) {
        this.deps.logger?.error(
          { err: error, attemptId: source.attempt_id },
          'improvement plan sweep failed for one result',
        );
      }
    }
    processed += await this.closeStale({});
    for (const plan of await repository.unnotifiedPlans(BATCH)) {
      try {
        if (await this.notifyReady(plan.id)) processed += 1;
      } catch (error) {
        this.deps.logger?.error(
          { err: error, planId: plan.id },
          'improvement plan notification failed',
        );
      }
    }
    for (const plan of await repository.plansWithUnsyncedProgress(BATCH)) {
      try {
        await this.settle(plan.student_id, plan.id);
        processed += 1;
      } catch (error) {
        this.deps.logger?.error(
          { err: error, planId: plan.id },
          'improvement plan progress sync failed',
        );
      }
    }
    return { processed };
  }

  // --- notifications -------------------------------------------------------------------------------

  /**
   * Sends the "plan ready" notification once: `notified_at` is claimed in the same transaction as
   * the notification, so a failure leaves it unset and the sweep retries.
   */
  async notifyReady(planId: string): Promise<boolean> {
    try {
      return await withTransaction(this.deps.db, async (trx) => {
        const repository = this.repository(trx);
        const plan = await repository.lockPlan(planId);
        if (!plan || plan.status !== 'ACTIVE' || plan.notified_at) return false;
        if (!(await repository.claimReadyNotification(planId, this.now()))) return false;
        await new NotificationPublisher(trx).notify({
          organizationId: plan.organization_id,
          userId: plan.student_id,
          category: 'IMPROVEMENT_PLAN',
          title: NOTIFICATION_TITLE,
          message: NOTIFICATION_MESSAGE,
          link: NOTIFICATION_LINK,
        });
        return true;
      });
    } catch (error) {
      this.deps.logger?.error({ err: error, planId }, 'improvement plan notification failed');
      return false;
    }
  }

  private async notifyMilestone(plan: PlanRow, milestone: 50 | 100): Promise<void> {
    try {
      await withTransaction(this.deps.db, async (trx) => {
        const repository = this.repository(trx);
        if (!(await repository.claimMilestone(plan.id, milestone))) return;
        const text = MILESTONE_MESSAGES[milestone];
        await new NotificationPublisher(trx).notify({
          organizationId: plan.organization_id,
          userId: plan.student_id,
          category: 'IMPROVEMENT_PLAN',
          title: text.title,
          message: text.message,
          link: NOTIFICATION_LINK,
        });
      });
    } catch (error) {
      this.deps.logger?.error({ err: error, planId: plan.id }, 'improvement plan milestone failed');
    }
  }

  // ==========================================================================================
  // Reading (student)
  // ==========================================================================================

  private async studentOf(userId: string): Promise<StudentRow> {
    const student = await this.repository().student(userId);
    if (!student) throw AppError.forbidden(undefined, 'no-student-profile');
    return student;
  }

  private unavailable(reason: UnavailableReason): AppError {
    return new AppError('IMPROVEMENT_PLAN_NOT_AVAILABLE', {
      details: [{ field: 'reason', issue: reason }],
    });
  }

  /**
   * Counts newly evaluated practice attempts, refreshes when enough are new, and returns the
   * plan as it now stands. Runs on every read of an ACTIVE plan.
   */
  private async settle(userId: string, planId: string): Promise<PlanRow> {
    const repository = this.repository();
    await repository.syncProgress(userId);
    let plan = await repository.planOf(userId, planId);
    if (!plan) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    if (plan.status === 'ACTIVE') {
      const progressCount = (await repository.progressOf(plan.id)).length;
      if (
        autoRefreshDue(
          progressCount - plan.refresh_progress_count,
          configOfPlan(plan).refreshAfterPracticeTests,
        )
      ) {
        await this.runRefresh(plan.id, false);
        plan = (await repository.planOf(userId, planId)) ?? plan;
      }
    }
    return plan;
  }

  /** The student's plan (own `planId`, else the ACTIVE one, else the newest), settled. */
  private async openPlan(
    userId: string,
    planId: string | undefined,
    options: { heal?: boolean } = {},
  ): Promise<{ student: StudentRow; plan: PlanRow }> {
    const student = await this.studentOf(userId);
    const repository = this.repository();
    let found = await repository.planOf(userId, planId);
    if (!found && planId) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    if (!found) {
      // A published result that has no plan yet (a failed hook): create it now.
      const sources = options.heal === false ? [] : await repository.sources({ studentId: userId });
      for (const source of sources) {
        if ((await this.generateFromSource(source)).kind !== 'UNAVAILABLE') break;
      }
      found = await repository.planOf(userId);
      if (!found) throw this.unavailable(await this.reasonForStudent(userId, repository));
    }
    const plan = await this.settle(userId, found.id);
    return { student, plan };
  }

  private async loadState(plan: PlanRow): Promise<PlanState> {
    const repository = this.repository();
    const [topics, materials, activities, tests, progress] = await Promise.all([
      repository.topicsOf(plan.id),
      repository.materialsOf(plan.id),
      repository.activitiesOf(plan.id),
      repository.testsOf(plan.id),
      repository.progressOf(plan.id),
    ]);
    const visible = new Map(
      (
        await visibleMaterialsByIds(
          this.deps.db,
          plan.student_id,
          materials.filter((row) => row.status !== 'REPLACED').map((row) => row.material_id),
        )
      ).map((item) => [item.id, item]),
    );
    return {
      plan,
      config: configOfPlan(plan),
      topics,
      materials,
      visible,
      activities: new Map(activities.map((row) => [row.material_id, row])),
      tests,
      progress,
    };
  }

  private analyze(state: PlanState): Analysis {
    const target = Number(state.plan.target_score);
    const done = (row: MaterialRow) => DONE.has(row.status);
    const effective = (row: MaterialRow) => done(row) || state.visible.has(row.material_id);
    let materialsTotal = 0;
    let materialsCompleted = 0;
    let testsTotal = 0;
    let testsCompleted = 0;
    const progressValues: number[] = [];
    const topicViews: TopicView[] = [];
    const ordered = [...state.topics].sort((a, b) => topicOrder2(a, b));
    for (const topic of ordered) {
      const rows = state.materials.filter((row) => row.topic_row_id === topic.id).filter(effective);
      const tests = state.tests.filter((test) => test.topic_row_id === topic.id);
      const achieved = topic.status === 'ACHIEVED';
      const rowsCounted = achieved ? rows.filter(done) : rows;
      const testsCounted = achieved ? tests.filter((test) => test.status === 'COMPLETED') : tests;
      materialsTotal += rowsCounted.length;
      materialsCompleted += rowsCounted.filter(done).length;
      testsTotal += testsCounted.length;
      testsCompleted += testsCounted.filter((test) => test.status === 'COMPLETED').length;
      const best = this.bestPractice(state.progress, topic.id);
      const progress = topicProgress({
        previousScore: Number(topic.previous_score),
        targetScore: target,
        bestPractice: best,
        hasTests: tests.length > 0,
        materialsTotal: rows.length,
        materialsCompleted: rows.filter(done).length,
        achieved,
      });
      progressValues.push(progress);
      topicViews.push({
        topicId: topic.topic_id,
        sectionId: topic.section_id,
        topicName: topic.topic_name,
        sectionName: topic.section_name,
        previousScore: Number(topic.previous_score),
        priority: topic.priority,
        targetScore: target,
        currentScore: best ?? (topic.current_score === null ? null : Number(topic.current_score)),
        progressPercentage: progress,
        status: topic.status,
        materialsCount: rows.filter((row) => row.status !== 'REPLACED').length,
        practiceTestsCount: tests.length,
      });
    }
    const viewed = state.materials.filter(
      (row) => effective(row) && state.activities.has(row.material_id),
    ).length;
    const overall = overallProgress({
      materials: { completed: materialsCompleted, total: materialsTotal },
      practice: { completed: testsCompleted, total: testsTotal },
      topicProgress: progressValues,
    });
    return {
      topicViews,
      overall,
      materialsViewed: viewed,
      materialsCompleted,
      materialsTotal,
      testsCompleted,
      testsTotal,
    };
  }

  private bestPractice(progress: readonly ProgressRow[], topicRowId: string): number | null {
    const values = progress
      .filter((row) => row.topic_row_id === topicRowId)
      .map((row) => Number(row.percentage));
    return values.length === 0 ? null : Math.max(...values);
  }

  /** Completes an ACTIVE plan at 100 % and sends the milestone notifications (50 % and 100 %). */
  private async afterProgress(state: PlanState, analysis: Analysis): Promise<PlanRow> {
    let plan = state.plan;
    if (plan.status === 'ACTIVE' && analysis.overall.overall >= 100) {
      const completed = await withTransaction(this.deps.db, async (trx) => {
        const repository = this.repository(trx);
        const locked = await repository.lockPlan(plan.id);
        if (!locked || locked.status !== 'ACTIVE') return false;
        await repository.setPlanStatus(plan.id, 'COMPLETED');
        return true;
      });
      if (completed) {
        await this.audit('completed', plan.id, {
          materials: analysis.materialsCompleted,
          practiceTests: analysis.testsCompleted,
        });
        plan = { ...plan, status: 'COMPLETED' };
      }
    }
    const milestone = crossedMilestone(analysis.overall.overall, plan.milestone_notified);
    if (milestone && (plan.status === 'ACTIVE' || plan.status === 'COMPLETED')) {
      await this.notifyMilestone(plan, milestone);
    }
    return plan;
  }

  private async view(student: StudentRow, plan: PlanRow): Promise<PlanView> {
    const state = await this.loadState(plan);
    const analysis = this.analyze(state);
    const settled = await this.afterProgress(state, analysis);
    return this.buildPlanView(student, { ...state, plan: settled }, analysis);
  }

  private materialViews(state: PlanState): MaterialRecommendation[] {
    const topicById = new Map(state.topics.map((topic) => [topic.id, topic]));
    const rank = (row: MaterialRow) => {
      const topic = topicById.get(row.topic_row_id);
      return {
        done: row.status === 'COMPLETED' ? 1 : 0,
        priority: topic?.priority === 'HIGH' ? 0 : 1,
        previous: Number(topic?.previous_score ?? 0),
      };
    };
    return state.materials
      .filter((row) => row.status !== 'REPLACED' && state.visible.has(row.material_id))
      .sort((a, b) => {
        const x = rank(a);
        const y = rank(b);
        return (
          x.done - y.done ||
          x.priority - y.priority ||
          x.previous - y.previous ||
          a.recommendation_priority - b.recommendation_priority
        );
      })
      .flatMap((row) => {
        const material = state.visible.get(row.material_id);
        const topic = topicById.get(row.topic_row_id);
        if (!material || !topic) return [];
        const activity = state.activities.get(row.material_id);
        const progress = materialState(activity ? { type: activity.activity_type } : null);
        return [
          {
            materialId: material.id,
            title: material.title,
            type: material.type,
            topic: topic.topic_name,
            difficulty: material.difficulty,
            priority: topic.priority,
            reason: row.recommendation_reason,
            downloadAllowed: material.downloadAllowed,
            progress: {
              ...progress,
              progressPercentage: progress.completed ? 100 : (activity?.progress_percentage ?? 0),
            },
          },
        ];
      });
  }

  private practiceViews(state: PlanState): PracticeRecommendation[] {
    const topicById = new Map(state.topics.map((topic) => [topic.id, topic]));
    return state.tests.flatMap((test) => {
      const topic = topicById.get(test.topic_row_id);
      if (!topic) return [];
      const taken = state.progress.filter((row) => row.practice_test_id === test.id);
      return [
        {
          practiceTestId: test.id,
          title: test.title,
          topic: topic.topic_name,
          difficulty: test.difficulty,
          questionCount: test.question_count,
          durationMinutes: test.duration_minutes,
          bestScore:
            taken.length === 0 ? null : Math.max(...taken.map((row) => Number(row.percentage))),
          attempts: taken.length,
          recommended: true as const,
          status: test.status,
        },
      ];
    });
  }

  private async reattempt(student: StudentRow, plan: PlanRow) {
    const none = { possible: false, nextExamId: null, nextExamStartsAt: null };
    if (!student.category_id || plan.status === 'CANCELLED') return none;
    const exam = await this.repository().nextLevelOneExam(
      student.user_id,
      student.organization_id,
      student.category_id,
      this.now(),
    );
    return exam
      ? {
          possible: true,
          nextExamId: exam.id,
          nextExamStartsAt: exam.starts_at ? exam.starts_at.toISOString() : null,
        }
      : none;
  }

  private async buildPlanView(
    student: StudentRow,
    state: PlanState,
    analysis: Analysis,
  ): Promise<PlanView> {
    const { plan } = state;
    const unmapped = state.topics
      .filter((topic) => (topic.is_section_level ? !topic.section_id : !topic.topic_id))
      .map((topic) => topic.topic_name);
    return {
      planId: plan.id,
      version: plan.plan_version,
      status: plan.status,
      generatedAt: plan.generated_at.toISOString(),
      lastRefreshedAt: plan.last_refreshed_at?.toISOString() ?? null,
      sourceExam: { id: plan.source_exam_id, title: plan.source_exam_title },
      sourceAttemptId: plan.source_attempt_id,
      overallScore: Number(plan.overall_score),
      targetScore: Number(plan.target_score),
      headline: headlineFor(analysis.overall.overall),
      note: plan.note,
      strengths: plan.strengths,
      priorityTopics: analysis.topicViews,
      recommendedMaterials: this.materialViews(state).slice(0, MAX_VIEW_ITEMS),
      practiceTests: this.practiceViews(state).slice(0, MAX_VIEW_ITEMS),
      progress: {
        materialsViewed: analysis.materialsViewed,
        materialsTotal: analysis.materialsTotal,
        testsCompleted: analysis.testsCompleted,
        testsTotal: analysis.testsTotal,
        overall: analysis.overall.overall,
      },
      reattempt: await this.reattempt(student, plan),
      unmappedTopics: unmapped,
    };
  }

  // --- endpoints -----------------------------------------------------------------------------------

  async getPlan(userId: string, planId?: string): Promise<PlanView> {
    const { student, plan } = await this.openPlan(userId, planId);
    return this.view(student, plan);
  }

  async listPlans(userId: string): Promise<PlanSummary[]> {
    await this.studentOf(userId);
    const repository = this.repository();
    await repository.syncProgress(userId);
    const plans = await repository.plansOf(userId);
    const result: PlanSummary[] = [];
    for (const plan of plans) {
      const state = await this.loadState(plan);
      result.push({
        planId: plan.id,
        version: plan.plan_version,
        status: plan.status,
        sourceAttemptId: plan.source_attempt_id,
        sourceExam: { id: plan.source_exam_id, title: plan.source_exam_title },
        generatedAt: plan.generated_at.toISOString(),
        overallScore: Number(plan.overall_score),
        overallProgress: this.analyze(state).overall.overall,
      });
    }
    return result;
  }

  /** `POST /generate`: reads (and when missing and eligible, creates) the plan of an own attempt. */
  async generate(
    userId: string,
    attemptId: string,
  ): Promise<GenerateResult & { httpStatus: 200 | 201 }> {
    await this.studentOf(userId);
    const repository = this.repository();
    if (!(await repository.ownAttempt(userId, attemptId))) {
      throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    }
    const outcome = await this.generateImprovementPlan(attemptId);
    if (outcome.kind === 'UNAVAILABLE') throw this.unavailable(outcome.reason);
    const plan = await repository.planOf(userId, outcome.planId);
    if (!plan) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    const state = await this.loadState(plan);
    const analysis = this.analyze(state);
    return {
      planId: plan.id,
      status: plan.status,
      created: outcome.kind === 'CREATED',
      priorityTopics: analysis.topicViews,
      unmappedTopics: state.topics
        .filter((topic) => (topic.is_section_level ? !topic.section_id : !topic.topic_id))
        .map((topic) => topic.topic_name),
      httpStatus: outcome.kind === 'CREATED' ? 201 : 200,
    };
  }

  async topics(userId: string, planId?: string): Promise<TopicView[]> {
    const { plan } = await this.openPlan(userId, planId);
    return this.analyze(await this.loadState(plan)).topicViews;
  }

  async materials(userId: string, query: MaterialsQuery) {
    const { plan } = await this.openPlan(userId, query.planId);
    const state = await this.loadState(plan);
    let items = this.materialViews(state);
    if (query.topicId) {
      const rowIds = new Set(
        state.topics.filter((topic) => topic.topic_id === query.topicId).map((topic) => topic.id),
      );
      const ids = new Set(
        state.materials.filter((row) => rowIds.has(row.topic_row_id)).map((row) => row.material_id),
      );
      items = items.filter((item) => ids.has(item.materialId));
    }
    if (query.difficulty) items = items.filter((item) => item.difficulty === query.difficulty);
    const start = (query.page - 1) * query.pageSize;
    return {
      items: items.slice(start, start + query.pageSize),
      pagination: buildPageMeta({ page: query.page, pageSize: query.pageSize }, items.length),
    };
  }

  async practiceTests(userId: string, planId?: string): Promise<PracticeRecommendation[]> {
    const { plan } = await this.openPlan(userId, planId);
    return this.practiceViews(await this.loadState(plan));
  }

  async progress(userId: string, planId?: string): Promise<ProgressView> {
    const { plan } = await this.openPlan(userId, planId);
    const state = await this.loadState(plan);
    const analysis = this.analyze(state);
    await this.afterProgress(state, analysis);
    return {
      practice: summarizePractice(state.progress.map((row) => Number(row.percentage))),
      materials: {
        viewed: analysis.materialsViewed,
        completed: analysis.materialsCompleted,
        totalRecommended: analysis.materialsTotal,
      },
      topics: analysis.topicViews,
      overall: analysis.overall,
    };
  }

  async progressHistory(userId: string, query: { planId?: string; topicId?: string }) {
    const { plan } = await this.openPlan(userId, query.planId);
    const state = await this.loadState(plan);
    const topicById = new Map(state.topics.map((topic) => [topic.id, topic]));
    return state.progress.flatMap((row) => {
      const topic = topicById.get(row.topic_row_id);
      if (!topic || (query.topicId && topic.topic_id !== query.topicId)) return [];
      return [
        {
          date: row.completed_at.toISOString(),
          topic: topic.topic_name,
          topicId: topic.topic_id,
          score: Number(row.percentage),
          practiceTestId: row.practice_test_id,
        },
      ];
    });
  }

  // ==========================================================================================
  // Material activity (decision 10)
  // ==========================================================================================

  async recordActivity(userId: string, materialId: string, body: ActivityBody, planId?: string) {
    await this.studentOf(userId);
    const repository = this.repository();
    const plan = await repository.planOf(userId, planId);
    if (!plan) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    const row = await repository.materialOfPlan(plan.id, materialId);
    if (!row) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    if (plan.status !== 'ACTIVE' && plan.status !== 'COMPLETED')
      throw new AppError('PLAN_NOT_ACTIVE');
    const [material] = await visibleMaterialsByIds(this.deps.db, userId, [materialId]);
    // Archived or hidden since it was recommended: it is gone for the student.
    if (!material) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');

    const config = configOfPlan(plan);
    const now = this.now();
    const saved = await withTransaction(this.deps.db, async (trx) => {
      const tx = this.repository(trx);
      const current = await tx.lockActivity(userId, plan.id, materialId);
      const decision = evaluateActivity(
        current
          ? {
              type: current.activity_type,
              progress: current.progress_percentage,
              openedAt: current.opened_at,
              startedAt: current.started_at,
              completedAt: current.completed_at,
            }
          : null,
        body,
        { type: material.type },
        now,
        config.minimumReadSeconds,
      );
      if (!decision.ok) {
        throw new AppError('ACTIVITY_NOT_ELIGIBLE', { message: decision.message });
      }
      if (decision.changed) {
        await tx.saveActivity(userId, plan.id, materialId, {
          type: decision.next.type,
          progress: decision.next.progress,
          openedAt: decision.next.openedAt,
          startedAt: decision.next.startedAt,
          completedAt: decision.next.completedAt,
        });
        if (decision.next.type === 'COMPLETED') await tx.setMaterialStatus(row.id, 'COMPLETED');
        else if (
          (decision.next.type === 'STARTED' || decision.next.type === 'PROGRESS') &&
          row.status === 'RECOMMENDED'
        ) {
          await tx.setMaterialStatus(row.id, 'STARTED');
        }
      }
      return decision.next;
    });
    if (saved.type === 'COMPLETED') {
      // Completing the last item can finish the plan; milestones follow.
      const fresh = await repository.planOf(userId, plan.id);
      if (fresh) await this.view(await this.studentOf(userId), fresh);
    }
    const progress = materialState({ type: saved.type });
    return {
      materialId,
      progress: {
        ...progress,
        progressPercentage: progress.completed ? 100 : saved.progress,
      },
    };
  }

  // ==========================================================================================
  // Practice tests (decision 7)
  // ==========================================================================================

  async startPracticeTest(principal: Principal, practiceTestId: string) {
    const repository = this.repository();
    const test = await repository.ownTest(principal.userId, practiceTestId);
    if (!test) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    if (test.plan_status !== 'ACTIVE') throw new AppError('PRACTICE_TEST_NOT_AVAILABLE');
    const plan = await repository.planOf(principal.userId, test.plan_id);
    if (!plan) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    const config = configOfPlan(plan);

    const practice = new PracticeTestsService({
      db: this.deps.db,
      audit: this.deps.audit,
      settings: this.deps.settings,
      timeZone: this.deps.timeZone,
      publicOrganizationId: this.deps.publicOrganizationId ?? null,
    });
    const { attempt, created } = await practice.createAttempt(
      principal,
      { testType: 'PRACTICE' },
      {
        improvementTestId: test.id,
        title: test.title,
        questionCount: test.question_count,
        durationSeconds: test.duration_minutes * 60,
        minimumQuestions: config.minimumPracticeQuestions,
        filter: {
          topics: test.pool_filter.topics ?? [],
          subject: test.pool_filter.subject ?? null,
          difficulty: test.pool_filter.difficulty ?? null,
        },
      },
    );
    if (test.status === 'RECOMMENDED') await repository.setTestStatus(test.id, 'IN_PROGRESS');
    return {
      attemptId: attempt.attemptId,
      practiceTestId: test.id,
      questionCount: attempt.totalQuestions,
      durationMinutes: Math.max(1, Math.ceil(attempt.durationSeconds / 60)),
      resumed: !created,
      startedAt: attempt.createdAt,
      created,
    };
  }

  // ==========================================================================================
  // Refresh (decision 11)
  // ==========================================================================================

  async refresh(userId: string, planId?: string): Promise<PlanView & { refreshed: boolean }> {
    const student = await this.studentOf(userId);
    const repository = this.repository();
    const found = await repository.planOf(userId, planId);
    if (!found) throw new AppError('IMPROVEMENT_PLAN_NOT_FOUND');
    if (found.status !== 'ACTIVE') throw new AppError('PLAN_NOT_ACTIVE');
    const refreshed = await this.runRefresh(found.id, true);
    const plan = (await repository.planOf(userId, found.id)) ?? found;
    return { ...(await this.view(student, plan)), refreshed };
  }

  /**
   * Under a row lock on the plan: counts practice progress, re-ranks the topics, replaces
   * completed recommendations by the next material and difficulty, writes a snapshot. A refresh
   * with nothing new (manual) changes nothing and returns false.
   */
  private async runRefresh(planId: string, manual: boolean): Promise<boolean> {
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      const plan = await repository.lockPlan(planId);
      if (!plan || plan.status !== 'ACTIVE') return null;
      await repository.syncProgress(plan.student_id);
      const [topics, materials, progress, tests] = await Promise.all([
        repository.topicsOf(plan.id),
        repository.materialsOf(plan.id),
        repository.progressOf(plan.id),
        repository.testsOf(plan.id),
      ]);
      const completedMaterials = materials.filter((row) => DONE.has(row.status)).length;
      const current = { progressCount: progress.length, completedMaterials };
      if (
        manual &&
        !hasNewActivity(current, {
          progressCount: plan.refresh_progress_count,
          completedMaterials: plan.refresh_completed_materials,
        })
      ) {
        return null;
      }
      const config = configOfPlan(plan);
      const student = await repository.student(plan.student_id);
      if (!student) return null;

      // 1. re-rank the topics from the best practice result of each.
      const ranked = new Map<string, TopicRow>();
      for (const topic of topics) {
        const best = this.bestPractice(progress, topic.id);
        const next = reRankTopic({ priority: topic.priority, status: topic.status }, best, config);
        const currentScore =
          best ?? (topic.current_score === null ? null : Number(topic.current_score));
        if (
          next.priority !== topic.priority ||
          next.status !== topic.status ||
          currentScore !== (topic.current_score === null ? null : Number(topic.current_score))
        ) {
          await repository.updateTopic(topic.id, {
            priority: next.priority,
            status: next.status,
            currentScore,
          });
        }
        ranked.set(topic.id, {
          ...topic,
          priority: next.priority,
          status: next.status,
          current_score: currentScore === null ? null : String(currentScore),
        });
      }

      // 2. completed (or hidden) recommendations of topics that still need work are replaced.
      const visible = new Map(
        (
          await visibleMaterialsByIds(
            trx,
            plan.student_id,
            materials.filter((row) => row.status !== 'REPLACED').map((row) => row.material_id),
          )
        ).map((item) => [item.id, item]),
      );
      const taken = new Set(materials.map((row) => row.material_id));
      const open = [...ranked.values()].filter((topic) => topic.status === 'IN_PROGRESS');
      const inputs = [];
      for (const topic of open) {
        const rows = materials.filter((row) => row.topic_row_id === topic.id);
        const live = rows.filter((row) => row.status !== 'REPLACED');
        const hidden = live.filter(
          (row) => row.status !== 'COMPLETED' && !visible.has(row.material_id),
        );
        const candidates = await this.candidatesForExecutor(trx, plan.student_id, topic, {
          levelId: plan.exam_level_id,
          categoryId: student.category_id,
          taken,
        });
        inputs.push({
          topicKey: topic.id,
          topicName: topic.topic_name,
          priority: topic.priority,
          previousScore: Number(topic.previous_score),
          candidates,
          existing: live
            .filter((row) => !hidden.includes(row))
            .map((row) => ({
              difficulty: visible.get(row.material_id)?.difficulty ?? null,
              status: row.status,
            })),
          maxMaterialsPerTopic: config.maxMaterialsPerTopic,
        });
      }
      const lastPriority = await repository.lastMaterialPriority(plan.id);
      const picks = this.strategy.recommendMaterials(inputs, lastPriority + 1);
      let replaced = 0;
      for (const topic of open) {
        const own = picks.filter((pick) => pick.topicKey === topic.id);
        if (own.length === 0) continue;
        const replaceable = materials
          .filter((row) => row.topic_row_id === topic.id && row.status !== 'REPLACED')
          .filter((row) => row.status === 'COMPLETED' || !visible.has(row.material_id))
          .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
        for (const row of replaceable.slice(0, own.length)) {
          await repository.setMaterialStatus(row.id, 'REPLACED');
          replaced += 1;
        }
      }
      const added = await repository.insertMaterials(
        picks.map((pick) => ({
          planId: plan.id,
          topicRowId: pick.topicKey,
          materialId: pick.materialId,
          priority: pick.priority,
          reason: pick.reason,
        })),
      );

      // 3. the next practice difficulty of topics that still need work.
      const { names } = await this.taxonomyTopicNames(plan.organization_id);
      const evaluationId = await repository.activeEvaluationId(plan.source_attempt_id);
      const secondsPerQuestion = student.category_id
        ? await practiceSecondsPerQuestion(trx, plan.organization_id, student.category_id)
        : 15;
      let testPriority = (await repository.lastTestPriority(plan.id)) + 1;
      let newTests = 0;
      for (const topic of open) {
        const own = tests.filter((test) => test.topic_row_id === topic.id);
        const wanted = this.strategy.desiredPracticeTests({
          topicKey: topic.id,
          priority: topic.priority,
          tests: own.map((test) => ({
            difficulty: test.difficulty,
            completed: test.status === 'COMPLETED',
          })),
        });
        const planned = await this.planTests(
          trx,
          {
            organizationId: plan.organization_id,
            categoryId: student.category_id,
            evaluationId,
            config,
            secondsPerQuestion,
            taxonomyTopicNames: names,
          },
          topic,
          wanted,
          testPriority,
        );
        for (const test of planned) {
          if (await repository.insertTest({ ...test, planId: plan.id })) {
            newTests += 1;
            testPriority += 1;
          }
        }
      }

      const revision = plan.revision + 1;
      await repository.insertSnapshot(plan.id, revision, {
        topics: [...ranked.values()].map((topic) => ({
          topic: topic.topic_name,
          section: topic.section_name,
          priority: topic.priority,
          status: topic.status,
          previousScore: Number(topic.previous_score),
          currentScore: topic.current_score === null ? null : Number(topic.current_score),
        })),
        replacedMaterials: replaced,
        newMaterials: picks.map((pick) => ({
          materialId: pick.materialId,
          priority: pick.priority,
        })),
        newPracticeTests: newTests,
        practiceAttempts: progress.length,
      });
      await repository.touchRefresh(plan.id, {
        revision,
        progressCount: progress.length,
        completedMaterials,
        now: this.now(),
      });
      return {
        planId: plan.id,
        counts: { replaced, added, newTests, practiceAttempts: progress.length, revision },
      };
    });
    if (!result) return false;
    await this.audit('refreshed', result.planId, result.counts);
    return true;
  }

  private async candidatesForExecutor(
    executor: DbExecutor,
    studentId: string,
    topic: Pick<TopicRow, 'topic_id' | 'section_id'>,
    context: { levelId: string; categoryId: string | null; taken: ReadonlySet<string> },
  ): Promise<MaterialCandidate[]> {
    const filter = topic.topic_id
      ? { topicId: topic.topic_id }
      : topic.section_id
        ? { sectionId: topic.section_id }
        : null;
    if (!filter) return [];
    const found = await visibleMaterialsForStudent(executor, studentId, filter);
    return found
      .filter(
        (item) =>
          !context.taken.has(item.id) &&
          (item.levelId === null || item.levelId === context.levelId) &&
          (item.categoryId === null || item.categoryId === context.categoryId),
      )
      .map((item) => ({
        materialId: item.id,
        title: item.title,
        difficulty: item.difficulty,
        publishedAt: item.publishedAt,
      }));
  }
}

function topicOrder2(
  a: Pick<TopicRow, 'priority' | 'previous_score' | 'source_key'>,
  b: Pick<TopicRow, 'priority' | 'previous_score' | 'source_key'>,
): number {
  return topicOrder(
    { priority: a.priority, previousScore: Number(a.previous_score), topicKey: a.source_key },
    { priority: b.priority, previousScore: Number(b.previous_score), topicKey: b.source_key },
  );
}
