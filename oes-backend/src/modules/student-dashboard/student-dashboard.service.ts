import { CacheKeys, type CacheService } from '../../common/cache/index.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { DbExecutor } from '../../database/transaction.js';
import { todayInTimeZone } from '../auth/index.js';
import { resolveRegistrationFee } from '../payments/index.js';
import { effectiveDailyLimit } from '../practice-tests/practice-tests.rules.js';
import {
  DEFAULT_PRACTICE_DAILY_LIMIT,
  PRACTICE_DAILY_LIMIT_SETTING,
} from '../system-settings/index.js';

import {
  canPayNow,
  evaluateExamEligibility,
  examWindow,
  paymentDisplayStatus,
  practiceUsage,
  qualificationFromOutcome,
} from './dashboard.rules.js';
import { StudentDashboardRepository } from './student-dashboard.repository.js';
import type { StudentDashboardDto } from './student-dashboard.schemas.js';

const WIDGET_LIMIT = 10;

/** Money is `numeric(12, 2)`; the API sends whole minor units (paise, cents). */
const toMinor = (amount: string | number) => Math.round(Number(amount) * 100);

/** Only https links and in-app paths are offered; anything else is not a destination. */
function safeUrl(value: string | null): string | null {
  if (!value) return null;
  return /^https:\/\//i.test(value) ? value : null;
}

/**
 * Builds the student dashboard (R18). The student is the authenticated principal: nothing in the
 * request chooses whose data is returned. The work runs in three rounds (the student, then the
 * independent widgets in parallel, then the widgets that depend on the level or the exam), so a
 * request costs a handful of indexed queries instead of one call per widget.
 */
export class StudentDashboardService {
  private readonly repository: StudentDashboardRepository;

  constructor(
    private readonly db: DbExecutor,
    private readonly settings: TenantSettingsProvider,
    private readonly timeZone: string,
    private readonly clock: () => Date = () => new Date(),
    /** Leaderboard cache (docs/caching.md); published results invalidate it. */
    private readonly leaderboardCache?: { cache: CacheService; ttlSeconds: number },
  ) {
    this.repository = new StudentDashboardRepository(db);
  }

  async getDashboard(principal: Principal): Promise<StudentDashboardDto> {
    const now = this.clock();
    const repository = this.repository;

    const student = await repository.findStudent(principal.userId);
    // A STUDENT-role account without a profile row is inconsistent data: show nothing.
    if (!student) throw AppError.forbidden();
    const tenant = { organizationId: student.organization_id, schoolId: student.school_id };
    const userId = student.user_id;

    const [
      levels,
      registrationLevelId,
      feePayment,
      feeSetting,
      limitSetting,
      usedToday,
      limitOverride,
      examResult,
      practiceResult,
      exam,
      notifications,
      announcements,
    ] = await Promise.all([
      repository.listActiveLevels(student.organization_id),
      repository.latestRegistrationLevelId(userId),
      repository.latestRegistrationFeePayment(userId),
      // The same fee the payment page charges (category fee configuration, else the default).
      resolveRegistrationFee(this.db, this.settings, student, todayInTimeZone(now, this.timeZone)),
      this.settings.get(
        tenant,
        PRACTICE_DAILY_LIMIT_SETTING.key,
        PRACTICE_DAILY_LIMIT_SETTING.schema,
      ),
      repository.countPracticeStartedToday(userId, now, this.timeZone),
      student.category_id
        ? repository.practiceLimitOverride(student.organization_id, student.category_id)
        : Promise.resolve(undefined),
      repository.latestExamResult(userId),
      repository.latestPracticeResult(userId),
      student.category_id
        ? repository.nextExam(student.organization_id, student.category_id, now)
        : Promise.resolve(undefined),
      repository.listNotifications(userId, WIDGET_LIMIT),
      repository.listAnnouncements(tenant, now, WIDGET_LIMIT),
    ]);

    // Current level: where the student last registered, otherwise the first active level.
    const currentLevel =
      levels.find((level) => level.id === registrationLevelId) ?? levels[0] ?? null;

    const [levelResult, participants, registration, attempts] = await Promise.all([
      currentLevel
        ? repository.latestPublishedResultAtLevel(userId, currentLevel.id)
        : Promise.resolve(undefined),
      examResult?.rank != null ? this.participantCount(examResult.exam_id) : Promise.resolve(0),
      exam ? repository.registrationFor(userId, exam.id) : Promise.resolve(undefined),
      exam ? repository.attemptCounts(userId, exam.id) : Promise.resolve(undefined),
    ]);

    const materials = await repository.listStudyMaterials(
      {
        organizationId: student.organization_id,
        schoolId: student.school_id,
        categoryId: student.category_id,
      },
      currentLevel?.id ?? null,
      exam?.id ?? null,
      WIDGET_LIMIT,
    );

    // --- payment -----------------------------------------------------------------------------
    const display = paymentDisplayStatus(feePayment?.status ?? null, student.account_status);
    const payable = display === 'PENDING' || display === 'FAILED' || display === 'PROCESSING';
    const amountDue = !payable
      ? null
      : feePayment
        ? { amountMinor: toMinor(feePayment.amount), currency: feePayment.currency }
        : feeSetting
          ? { amountMinor: Number(feeSetting.baseMinor), currency: feeSetting.currency }
          : null;

    // --- upcoming exam -----------------------------------------------------------------------
    const upcomingExam = exam
      ? this.buildExam(exam, student.account_status, now, registration, attempts)
      : null;

    // --- latest result: whichever is more recent, exam or practice ----------------------------
    const examAt = examResult?.published_at ?? null;
    const practiceAt = practiceResult?.completed_at ?? null;
    const useExam =
      examResult !== undefined && examAt !== null && (!practiceAt || examAt >= practiceAt);
    const latestResult: StudentDashboardDto['latestResult'] = useExam
      ? {
          id: examResult.id,
          title: examResult.title,
          kind: 'EXAM',
          percentage: Number(examResult.percentage),
          outcome: examResult.outcome,
          status: 'PUBLISHED',
          completedAt: examAt.toISOString(),
        }
      : practiceResult && practiceAt
        ? {
            id: practiceResult.id,
            title: practiceResult.title ?? 'Practice test',
            kind: 'PRACTICE',
            percentage:
              practiceResult.score_percentage === null
                ? null
                : Number(practiceResult.score_percentage),
            outcome: null,
            status: 'PUBLISHED',
            completedAt: practiceAt.toISOString(),
          }
        : null;

    // --- notifications and announcements, most relevant first ----------------------------------
    const items: StudentDashboardDto['notifications'] = [
      ...notifications.map((row) => ({
        id: row.id,
        kind: 'NOTIFICATION' as const,
        title: row.title,
        message: row.message,
        createdAt: row.created_at.toISOString(),
        read: row.read_at !== null,
      })),
      ...announcements.flatMap((row) =>
        row.published_at
          ? [
              {
                id: row.id,
                kind: 'ANNOUNCEMENT' as const,
                title: row.title,
                message: row.message,
                createdAt: row.published_at.toISOString(),
                read: null,
              },
            ]
          : [],
      ),
    ]
      // Unread notifications first (announcements count as unread news), then newest.
      .sort(
        (a, b) =>
          Number(a.read === true) - Number(b.read === true) ||
          b.createdAt.localeCompare(a.createdAt),
      )
      .slice(0, WIDGET_LIMIT);

    return {
      registration: { status: student.account_status },
      payment: { status: display, amountDue, canPay: canPayNow(student.account_status, display) },
      level: {
        current: currentLevel ? { id: currentLevel.id, name: currentLevel.name } : null,
        qualification: currentLevel
          ? {
              status: qualificationFromOutcome(levelResult?.outcome ?? null),
              updatedAt: levelResult?.published_at?.toISOString() ?? null,
            }
          : null,
      },
      upcomingExam,
      practice: practiceUsage(
        usedToday,
        effectiveDailyLimit(limitSetting?.limit ?? DEFAULT_PRACTICE_DAILY_LIMIT, limitOverride),
      ),
      latestResult,
      leaderboard:
        examResult?.rank != null && participants > 0
          ? { rank: examResult.rank, totalParticipants: participants, scopeLabel: examResult.title }
          : null,
      studyMaterials: materials.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        category: row.category_name ?? row.level_name ?? null,
        materialType: row.material_type,
        url: safeUrl(row.external_url),
      })),
      notifications: items,
    };
  }

  /**
   * Published results of an exam (the leaderboard's participant count). The same value for every
   * student of the exam, so it is cached per exam and dropped when results are published or the
   * ranking is recalculated.
   */
  private async participantCount(examId: string): Promise<number> {
    const load = async () => ({
      participants: await this.repository.countPublishedResults(examId),
    });
    if (!this.leaderboardCache) return (await load()).participants;
    const { cache, ttlSeconds } = this.leaderboardCache;
    const summary = await cache.getOrSet(CacheKeys.leaderboardSummary(examId), load, {
      ttlSeconds,
      lock: true,
    });
    return summary.participants;
  }

  private buildExam(
    exam: NonNullable<Awaited<ReturnType<StudentDashboardRepository['nextExam']>>>,
    accountStatus: string,
    now: Date,
    registration: { status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' } | undefined,
    attempts: { finished: number; hasInProgress: boolean } | undefined,
  ): StudentDashboardDto['upcomingExam'] {
    // `nextExam` only returns scheduled exams.
    const startsAt = exam.starts_at as Date;
    const endsAt = exam.ends_at ?? new Date(startsAt.getTime() + exam.duration_minutes * 60_000);
    const window = examWindow(now, startsAt, endsAt);
    const eligibility = evaluateExamEligibility({
      examStatus: exam.status,
      accountStatus,
      registrationStatus: registration?.status ?? null,
      window: window.status,
      maxAttempts: exam.max_attempts,
      finishedAttempts: attempts?.finished ?? 0,
      hasInProgressAttempt: attempts?.hasInProgress ?? false,
    });
    return {
      id: exam.id,
      title: exam.title,
      levelName: exam.level_name,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      durationMinutes: exam.duration_minutes,
      timeZone: this.timeZone,
      windowStatus: window.status,
      startsInSeconds: window.startsInSeconds,
      endsInSeconds: window.endsInSeconds,
      canStart: eligibility.canStart,
      registrationStatus: registration?.status ?? null,
    };
  }
}
