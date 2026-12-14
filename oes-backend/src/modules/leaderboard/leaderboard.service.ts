import type { Kysely } from 'kysely';

import type { CacheService } from '../../common/cache/index.js';
import { CacheKeys } from '../../common/cache/index.js';
import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, PAGINATION, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { examCycleOf } from '../certificates/index.js';
import {
  DEFAULT_LEADERBOARD_PRIVACY,
  LEADERBOARD_PRIVACY_SETTING,
  type LeaderboardPrivacy,
} from '../system-settings/index.js';

import {
  type EntryFilter,
  type EntryInsert,
  type EntryRow,
  type ExamGroupRow,
  LeaderboardRepository,
  type SnapshotRow,
} from './leaderboard.repository.js';
import {
  decimal,
  DEFAULT_RULES,
  displayName,
  normalizeRules,
  RANK_COLUMN,
  type RankingRule,
  rankStudents,
  readStoredRules,
  ruleIssues,
  SCOPE_GROUP,
  SCOPES,
  sectionPositionsOf,
} from './leaderboard.rules.js';
import type {
  LeaderboardDto,
  LeaderboardQuery,
  OptionsDto,
  OptionsQuery,
  PublishBody,
  RulesDto,
  SaveRulesBody,
  SnapshotDto,
  StatusDto,
} from './leaderboard.schemas.js';

/**
 * Leaderboard (docs/leaderboard-api.md). A leaderboard belongs to an organization's exam cycle
 * and level; admins reach it through any exam of that level and cycle. Rankings are calculated
 * once into an immutable snapshot (with a copy of the rules used), published explicitly, and
 * then only read: no student request ever ranks anything.
 */

export interface Logger {
  error(object: unknown, message: string): void;
}

export interface LeaderboardDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly settings?: TenantSettingsProvider;
  readonly cache?: CacheService;
  readonly cacheTtlSeconds: number;
  readonly timeZone: string;
  readonly logger?: Logger;
  readonly now?: () => Date;
}

/** A CALCULATING snapshot older than this was left by a crashed process. */
const STALE_CALCULATION_MS = 15 * 60_000;

interface Group {
  readonly organizationId: string;
  readonly exam: ExamGroupRow;
  readonly cycle: string | null;
  readonly exams: { id: string; title: string }[];
}

interface CachedPage {
  readonly total: number;
  readonly rows: readonly {
    studentId: string;
    rank: number;
    studentName: string;
    schoolName: string | null;
    score: number;
    percentage: number;
  }[];
}

const iso = (at: Date | null) => (at ? at.toISOString() : null);

function snapshotDto(row: SnapshotRow | undefined): SnapshotDto | null {
  if (!row) return null;
  return {
    rankingVersion: row.ranking_version,
    status: row.status,
    processedStudents: row.processed_students,
    ruleVersion: row.rule_version ?? 0,
    startedAt: row.started_at.toISOString(),
    completedAt: iso(row.completed_at),
    publishedAt: iso(row.published_at),
    error:
      row.error_code !== null
        ? { code: row.error_code, message: row.error_message ?? 'The calculation failed.' }
        : null,
  };
}

export class LeaderboardService {
  constructor(private readonly deps: LeaderboardDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private repository() {
    return new LeaderboardRepository(this.deps.db);
  }

  /** The exam's leaderboard group: its level and cycle, and every exam sharing them. */
  private async group(principal: Principal, examId: string): Promise<Group> {
    const { organizationId } = requireTenant(principal);
    const repository = this.repository();
    const exam = await repository.examGroup(organizationId, examId);
    if (!exam) throw AppError.notFound('exam');
    const cycle = examCycleOf(exam.starts_at, this.deps.timeZone);
    const exams = cycle
      ? (await repository.examsOfLevel(organizationId, exam.exam_level_id)).filter(
          (row) => examCycleOf(row.starts_at, this.deps.timeZone) === cycle,
        )
      : [{ id: exam.exam_id, title: exam.title, starts_at: exam.starts_at }];
    return {
      organizationId,
      exam,
      cycle,
      exams: exams.map((row) => ({ id: row.id, title: row.title })),
    };
  }

  // ==========================================================================================
  // Rules
  // ==========================================================================================

  async rules(principal: Principal, examId: string): Promise<RulesDto> {
    const { organizationId, exam } = await this.group(principal, examId);
    const stored = await this.repository().activeRules(organizationId, exam.exam_level_id);
    return {
      examId: exam.exam_id,
      level: exam.level_code,
      levelName: exam.level_name,
      ruleVersion: stored?.rule_version ?? 0,
      isDefault: !stored,
      rules: stored ? readStoredRules(stored.rules) : normalizeRules(DEFAULT_RULES),
      finalTieBreaker: 'STUDENT_ID',
      updatedAt: iso(stored?.created_at ?? null),
    };
  }

  /**
   * Saves the rules of the exam's level as a new version. `ruleVersion` is the version the
   * admin edited: a stale one is 409. Saving the same rules again creates no version.
   * Already calculated or published rankings keep the rules they were calculated with.
   */
  async saveRules(principal: Principal, examId: string, body: SaveRulesBody): Promise<RulesDto> {
    const issues = ruleIssues(body.rules);
    if (issues.length > 0) {
      throw AppError.validation(
        issues.map(({ field, issue }) => ({ field: `body.${field}`, issue })),
      );
    }
    const { organizationId, exam } = await this.group(principal, examId);
    const rules = normalizeRules(body.rules);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new LeaderboardRepository(trx);
      await repository.lockRules(organizationId, exam.exam_level_id);
      const current = await repository.activeRules(organizationId, exam.exam_level_id);
      const currentVersion = current?.rule_version ?? 0;
      if (body.ruleVersion !== currentVersion) throw new AppError('LEADERBOARD_RULES_CONFLICT');
      const currentRules = current ? readStoredRules(current.rules) : null;
      if (currentRules && JSON.stringify(currentRules) === JSON.stringify(rules)) {
        return { changed: false, previousVersion: currentVersion };
      }
      await repository.saveRules({
        organizationId,
        levelId: exam.exam_level_id,
        examId: exam.exam_id,
        version: currentVersion + 1,
        rules,
        userId: principal.userId,
      });
      return { changed: true, previousVersion: currentVersion };
    });
    if (outcome.changed) {
      await this.deps.audit.record({
        action: 'leaderboard.rules.updated',
        outcome: 'success',
        resource: { type: 'exam', id: exam.exam_id },
        metadata: {
          level: exam.level_code,
          previousRuleVersion: outcome.previousVersion,
          ruleVersion: outcome.previousVersion + 1,
          rules,
        },
      });
    }
    return this.rules(principal, examId);
  }

  // ==========================================================================================
  // Calculation and publication
  // ==========================================================================================

  async status(principal: Principal, examId: string): Promise<StatusDto> {
    const group = await this.group(principal, examId);
    const { organizationId, exam, cycle } = group;
    const repository = this.repository();
    const base = {
      examId: exam.exam_id,
      examCycle: cycle,
      level: exam.level_code,
      levelName: exam.level_name,
      exams: group.exams.map((row) => ({ examId: row.id, title: row.title })),
    };
    if (!cycle) {
      return {
        ...base,
        eligibleResults: 0,
        latest: null,
        published: null,
        canCalculate: false,
        canPublish: false,
        resultsChangedSinceCalculation: false,
        blockers: ['The exam has no start date, so its exam cycle is not known.'],
      };
    }
    const [latest, published] = await Promise.all([
      repository.latestSnapshot(organizationId, exam.exam_level_id, cycle),
      repository.snapshotByStatus(organizationId, exam.exam_level_id, cycle, 'PUBLISHED'),
    ]);
    const calculatedAt =
      latest && (latest.status === 'COMPLETED' || latest.status === 'PUBLISHED')
        ? latest.completed_at
        : null;
    const facts = await repository.publishedResultFacts(
      organizationId,
      group.exams.map((row) => row.id),
      calculatedAt,
    );
    const calculating =
      latest?.status === 'CALCULATING' &&
      this.now().getTime() - latest.started_at.getTime() < STALE_CALCULATION_MS;

    const blockers: string[] = [];
    if (facts.count === 0) blockers.push('No published results to rank yet.');
    if (calculating) blockers.push('A calculation is running.');
    if (!latest || latest.status === 'FAILED') blockers.push('Calculate the rankings first.');
    if (latest?.status === 'PUBLISHED') blockers.push('The latest ranking is already published.');
    if (facts.changedSince) {
      blockers.push('Published results changed after the latest calculation. Recalculate first.');
    }
    return {
      ...base,
      eligibleResults: facts.count,
      latest: snapshotDto(latest),
      published: snapshotDto(published),
      canCalculate: facts.count > 0 && !calculating,
      canPublish: latest?.status === 'COMPLETED' && !facts.changedSince,
      resultsChangedSinceCalculation: facts.changedSince,
      blockers,
    };
  }

  /**
   * Calculates a new ranking version of the exam's level and cycle from the published, eligible
   * results, with the level's current rules. Deterministic: the same results and rules always
   * give the same ranks. Overall, school, category and region ranks are stored together.
   */
  async calculate(principal: Principal, examId: string) {
    const group = await this.group(principal, examId);
    const { organizationId, exam, cycle } = group;
    if (!cycle) throw new AppError('LEADERBOARD_CYCLE_UNKNOWN');
    const levelId = exam.exam_level_id;
    const examIds = group.exams.map((row) => row.id);
    const repository = this.repository();

    const facts = await repository.publishedResultFacts(organizationId, examIds, null);
    if (facts.count === 0) throw new AppError('LEADERBOARD_NO_RESULTS');

    const stored = await repository.activeRules(organizationId, levelId);
    const rules = stored ? readStoredRules(stored.rules) : normalizeRules(DEFAULT_RULES);
    const ruleVersion = stored?.rule_version ?? null;

    const { snapshotId, version } = await this.startCalculation({
      organizationId,
      levelId,
      levelCode: exam.level_code,
      cycle,
      examId: exam.exam_id,
      examIds,
      ruleVersion,
      rules,
      userId: principal.userId,
    });

    try {
      const entries = await this.rank(organizationId, examIds, rules);
      await withTransaction(this.deps.db, async (trx) => {
        const writer = new LeaderboardRepository(trx);
        await writer.insertEntries(snapshotId, entries);
        await writer.completeSnapshot(snapshotId, entries.length, this.now());
      });
      const outcome = {
        examId: exam.exam_id,
        examCycle: cycle,
        level: exam.level_code,
        rankingVersion: version,
        processedStudents: entries.length,
        status: 'COMPLETED' as const,
      };
      await this.deps.audit.record({
        action: 'leaderboard.ranking.calculated',
        outcome: 'success',
        resource: { type: 'exam', id: exam.exam_id },
        metadata: { ...outcome, ruleVersion: ruleVersion ?? 0, examIds },
      });
      return outcome;
    } catch (error) {
      this.deps.logger?.error({ err: error, examId, snapshotId }, 'leaderboard calculation failed');
      await repository.failSnapshot(
        snapshotId,
        'CALCULATION_FAILED',
        'The ranking calculation failed. Try again; if it keeps failing, contact support.',
        this.now(),
      );
      await this.deps.audit.record({
        action: 'leaderboard.ranking.calculated',
        outcome: 'failure',
        resource: { type: 'exam', id: exam.exam_id },
        metadata: { examCycle: cycle, level: exam.level_code, rankingVersion: version },
      });
      throw error;
    }
  }

  /** Reserves the next version as CALCULATING; one calculation per group at a time. */
  private async startCalculation(values: {
    organizationId: string;
    levelId: string;
    levelCode: string;
    cycle: string;
    examId: string;
    examIds: string[];
    ruleVersion: number | null;
    rules: readonly RankingRule[];
    userId: string;
  }): Promise<{ snapshotId: string; version: number }> {
    try {
      return await withTransaction(this.deps.db, async (trx) => {
        const repository = new LeaderboardRepository(trx);
        await repository.lockGroup(values.organizationId, values.levelId, values.cycle);
        await repository.failStaleCalculations(
          values.organizationId,
          values.levelId,
          values.cycle,
          new Date(this.now().getTime() - STALE_CALCULATION_MS),
        );
        const running = await repository.snapshotByStatus(
          values.organizationId,
          values.levelId,
          values.cycle,
          'CALCULATING',
        );
        if (running) throw new AppError('LEADERBOARD_CALCULATION_IN_PROGRESS');
        const version = await repository.nextRankingVersion(
          values.organizationId,
          values.levelId,
          values.cycle,
        );
        const snapshotId = await repository.insertSnapshot({ ...values, version });
        return { snapshotId, version };
      });
    } catch (error) {
      // The partial unique index is the last line of defence against a concurrent start.
      if ((error as { code?: string }).code === '23505') {
        throw new AppError('LEADERBOARD_CALCULATION_IN_PROGRESS');
      }
      throw error;
    }
  }

  private async rank(
    organizationId: string,
    examIds: readonly string[],
    rules: readonly RankingRule[],
  ): Promise<EntryInsert[]> {
    const repository = this.repository();
    const population = await repository.population(organizationId, examIds);
    const positions = sectionPositionsOf(rules);
    const sections = new Map<string, Map<number, number>>();
    if (positions.length > 0) {
      const evaluationIds = population.flatMap((row) =>
        row.evaluation_id ? [row.evaluation_id] : [],
      );
      for (const row of await repository.sectionScores(evaluationIds, positions)) {
        const scores = sections.get(row.evaluation_id) ?? new Map<number, number>();
        scores.set(row.section_position, decimal(row.score));
        sections.set(row.evaluation_id, scores);
      }
    }
    const byStudent = new Map(population.map((row) => [row.student_id, row]));
    const ranked = rankStudents(
      population.map((row) => ({
        studentId: row.student_id,
        score: decimal(row.score),
        percentage: decimal(row.percentage),
        timeTakenSeconds: row.time_taken_seconds,
        submittedAt: row.submitted_at ? row.submitted_at.getTime() : null,
        sectionScores:
          (row.evaluation_id ? sections.get(row.evaluation_id) : undefined) ?? new Map(),
        schoolId: row.school_id,
        categoryId: row.category_id,
        region: row.region,
      })),
      rules,
    );
    return ranked.map((rank) => {
      const row = byStudent.get(rank.studentId);
      if (!row) throw new Error('ranked a student outside the population');
      return {
        studentId: row.student_id,
        resultId: row.result_id,
        examId: row.exam_id,
        schoolId: row.school_id,
        categoryId: row.category_id,
        region: row.region,
        overallRank: rank.overallRank,
        schoolRank: rank.schoolRank,
        categoryRank: rank.categoryRank,
        regionRank: rank.regionRank,
        score: decimal(row.score),
        percentage: decimal(row.percentage),
        percentile: rank.percentile,
        timeTakenSeconds: row.time_taken_seconds,
        submittedAt: row.submitted_at,
      };
    });
  }

  /**
   * Publishes the reviewed version. Only the latest version, COMPLETED, with no published
   * result changed since it was calculated, can be published; the previous publication becomes
   * SUPERSEDED. Publishing the version that is already published changes nothing.
   */
  async publish(principal: Principal, examId: string, body: PublishBody): Promise<StatusDto> {
    const group = await this.group(principal, examId);
    const { organizationId, exam, cycle } = group;
    if (!cycle) throw new AppError('LEADERBOARD_CYCLE_UNKNOWN');
    const levelId = exam.exam_level_id;
    const now = this.now();

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new LeaderboardRepository(trx);
      await repository.lockGroup(organizationId, levelId, cycle);
      const target = await repository.snapshotByVersion(
        organizationId,
        levelId,
        cycle,
        body.rankingVersion,
      );
      if (target?.status === 'PUBLISHED') return { published: false, previous: null };
      const latest = await repository.latestSnapshot(organizationId, levelId, cycle);
      if (!target || target.status !== 'COMPLETED' || latest?.id !== target.id) {
        throw new AppError('LEADERBOARD_VERSION_CONFLICT');
      }
      const facts = await repository.publishedResultFacts(
        organizationId,
        group.exams.map((row) => row.id),
        target.completed_at,
      );
      if (facts.changedSince) {
        throw new AppError('LEADERBOARD_VERSION_CONFLICT', {
          details: [
            {
              field: 'body.rankingVersion',
              issue: 'Published results changed after this calculation. Recalculate first.',
            },
          ],
        });
      }
      const previous = await repository.snapshotByStatus(
        organizationId,
        levelId,
        cycle,
        'PUBLISHED',
      );
      await repository.publish(target.id, previous?.id ?? null, principal.userId, now);
      return { published: true, previous: previous ?? null };
    });

    if (outcome.published) {
      if (outcome.previous && this.deps.cache) {
        await this.deps.cache.deleteByPattern(
          CacheKeys.leaderboardSnapshotPattern(outcome.previous.id),
        );
      }
      await this.deps.audit.record({
        action: 'leaderboard.snapshot.published',
        outcome: 'success',
        resource: { type: 'exam', id: exam.exam_id },
        metadata: {
          examCycle: cycle,
          level: exam.level_code,
          rankingVersion: body.rankingVersion,
          previousRankingVersion: outcome.previous?.ranking_version ?? null,
        },
      });
    }
    return this.status(principal, examId);
  }

  // ==========================================================================================
  // Student
  // ==========================================================================================

  private async studentOrganization(principal: Principal): Promise<string> {
    const organizationId = await this.repository().studentOrganization(principal.userId);
    if (!organizationId) throw new AppError('LEADERBOARD_NOT_PUBLISHED');
    return organizationId;
  }

  /**
   * The published snapshot asked for. Without a cycle or level, the latest published one the
   * student is ranked in, else the latest published one. Nothing published: 409.
   */
  private async resolveSnapshot(
    organizationId: string,
    studentId: string,
    query: { examCycleId?: string | undefined; level?: string | undefined },
  ): Promise<SnapshotRow> {
    const repository = this.repository();
    const candidates = (await repository.publishedSnapshots(organizationId)).filter(
      (row) =>
        (!query.examCycleId || row.exam_cycle === query.examCycleId) &&
        (!query.level || row.level_code === query.level),
    );
    if (candidates.length === 0) throw new AppError('LEADERBOARD_NOT_PUBLISHED');
    if (candidates.length === 1) return candidates[0] as SnapshotRow;
    const mine = await repository.snapshotsWithStudent(organizationId, studentId);
    const ids = new Set(candidates.map((row) => row.id));
    const preferred = mine.find((id) => ids.has(id));
    return candidates.find((row) => row.id === preferred) ?? (candidates[0] as SnapshotRow);
  }

  private async privacy(organizationId: string): Promise<LeaderboardPrivacy> {
    const stored = await this.deps.settings?.get(
      { organizationId },
      LEADERBOARD_PRIVACY_SETTING.key,
      LEADERBOARD_PRIVACY_SETTING.schema,
    );
    return stored ?? DEFAULT_LEADERBOARD_PRIVACY;
  }

  /** Validates the filters against the snapshot and fills the scope's group from the student. */
  private async filtersFor(
    snapshot: SnapshotRow,
    query: LeaderboardQuery,
    entry: EntryRow | undefined,
    privacy: LeaderboardPrivacy,
  ): Promise<EntryFilter> {
    // With schools hidden, grouping by school would reveal them: refused.
    if (!privacy.showSchool && (query.scope === 'SCHOOL' || query.schoolId)) {
      throw new AppError('LEADERBOARD_FILTER_INVALID', {
        details: [{ field: 'query.schoolId', issue: 'School rankings are not available.' }],
      });
    }
    const filter: EntryFilter = {
      schoolId: query.schoolId,
      categoryId: query.categoryId,
      region: query.regionId,
    };
    const group = SCOPE_GROUP[query.scope];
    const own = {
      schoolId: entry?.school_id,
      categoryId: entry?.category_id,
      regionId: entry?.region,
    };
    if (group === 'schoolId' && !filter.schoolId) filter.schoolId = own.schoolId ?? undefined;
    if (group === 'categoryId' && !filter.categoryId)
      filter.categoryId = own.categoryId ?? undefined;
    if (group === 'regionId' && !filter.region) filter.region = own.regionId ?? undefined;
    const missing =
      (group === 'schoolId' && !filter.schoolId) ||
      (group === 'categoryId' && !filter.categoryId) ||
      (group === 'regionId' && !filter.region);
    if (group && missing) {
      throw new AppError('LEADERBOARD_FILTER_INVALID', {
        details: [
          { field: `query.${group}`, issue: `Choose a value for the ${query.scope} ranking.` },
        ],
      });
    }

    const repository = this.repository();
    const checks: [string, EntryFilter][] = [
      ...(filter.schoolId
        ? [['query.schoolId', { schoolId: filter.schoolId }] as [string, EntryFilter]]
        : []),
      ...(filter.categoryId
        ? [['query.categoryId', { categoryId: filter.categoryId }] as [string, EntryFilter]]
        : []),
      ...(filter.region
        ? [['query.regionId', { region: filter.region }] as [string, EntryFilter]]
        : []),
    ];
    const found = await Promise.all(
      checks.map(([, value]) => repository.hasEntries(snapshot.id, value)),
    );
    const invalid = checks.filter((_, index) => !found[index]);
    if (invalid.length > 0) {
      throw new AppError('LEADERBOARD_FILTER_INVALID', {
        details: invalid.map(([field]) => ({
          field,
          issue: 'No ranked student matches this value in the selected exam cycle and level.',
        })),
      });
    }
    return filter;
  }

  async leaderboard(principal: Principal, query: LeaderboardQuery): Promise<LeaderboardDto> {
    const organizationId = await this.studentOrganization(principal);
    const snapshot = await this.resolveSnapshot(organizationId, principal.userId, query);
    const repository = this.repository();
    const [entry, privacy] = await Promise.all([
      repository.entryOf(snapshot.id, principal.userId),
      this.privacy(organizationId),
    ]);
    const filter = await this.filtersFor(snapshot, query, entry, privacy);
    const rankColumn = RANK_COLUMN[query.scope];
    const pagination = {
      page: query.page,
      pageSize: query.limit ?? query.pageSize ?? PAGINATION.defaultPageSize,
    };

    const load = async (): Promise<CachedPage> => {
      const { rows, total } = await repository.rankingPage(
        snapshot.id,
        rankColumn,
        filter,
        toLimitOffset(pagination),
      );
      return {
        total,
        rows: rows.map((row) => ({
          studentId: row.student_id,
          rank: row.rank,
          studentName: displayName(row.full_name, privacy.displayNameMode),
          schoolName: privacy.showSchool ? row.school_name : null,
          score: decimal(row.score),
          percentage: decimal(row.percentage),
        })),
      };
    };
    const cacheKey = CacheKeys.leaderboardPage(snapshot.id, {
      rankColumn,
      ...filter,
      ...pagination,
      ...privacy,
    });
    const page = this.deps.cache
      ? await this.deps.cache.getOrSet(cacheKey, load, {
          ttlSeconds: this.deps.cacheTtlSeconds,
          lock: true,
        })
      : await load();

    const inScope =
      entry &&
      entry[rankColumn] !== null &&
      (!filter.schoolId || entry.school_id === filter.schoolId) &&
      (!filter.categoryId || entry.category_id === filter.categoryId) &&
      (!filter.region || entry.region === filter.region);
    const isInsideCurrentPage = page.rows.some((row) => row.studentId === principal.userId);

    return {
      filters: {
        examCycleId: snapshot.exam_cycle,
        level: snapshot.level_code,
        levelName: snapshot.level_name,
        scope: query.scope,
        categoryId: filter.categoryId ?? null,
        schoolId: filter.schoolId ?? null,
        regionId: filter.region ?? null,
      },
      ranking: page.rows.map((row) => ({
        rank: row.rank,
        studentName: row.studentName,
        schoolName: row.schoolName,
        score: row.score,
        percentage: row.percentage,
        isCurrentStudent: row.studentId === principal.userId,
      })),
      pagination: buildPageMeta(pagination, page.total),
      studentPosition: inScope
        ? {
            rank: entry[rankColumn] ?? entry.overall_rank,
            score: decimal(entry.score),
            percentage: decimal(entry.percentage),
            percentile: decimal(entry.percentile),
            totalRanked: page.total,
            isInsideCurrentPage,
          }
        : null,
      rankingVersion: snapshot.ranking_version,
      publishedAt: iso(snapshot.published_at),
      privacy,
    };
  }

  /** The published leaderboards and the filter values of the selected one (never an error). */
  async options(principal: Principal, query: OptionsQuery): Promise<OptionsDto> {
    const organizationId = await this.studentOrganization(principal).catch(() => null);
    const empty: OptionsDto = {
      leaderboards: [],
      selected: null,
      categories: [],
      schools: [],
      regions: [],
      scopes: [...SCOPES],
    };
    if (!organizationId) return empty;
    const repository = this.repository();
    const published = await repository.publishedSnapshots(organizationId);
    if (published.length === 0) return empty;
    const snapshot = await this.resolveSnapshot(organizationId, principal.userId, query).catch(
      () => undefined,
    );
    const leaderboards = published.map((row) => ({
      examCycleId: row.exam_cycle,
      level: row.level_code,
      levelName: row.level_name,
      publishedAt: iso(row.published_at),
    }));
    if (!snapshot) return { ...empty, leaderboards };
    const [values, privacy] = await Promise.all([
      repository.filterOptions(snapshot.id),
      this.privacy(organizationId),
    ]);
    return {
      leaderboards,
      selected: { examCycleId: snapshot.exam_cycle, level: snapshot.level_code },
      categories: values.categories,
      // With the school hidden on the leaderboard, schools are not offered as a filter either.
      schools: privacy.showSchool ? values.schools : [],
      regions: values.regions.map((region) => ({ id: region, name: region })),
      scopes: privacy.showSchool ? [...SCOPES] : SCOPES.filter((scope) => scope !== 'SCHOOL'),
    };
  }
}
