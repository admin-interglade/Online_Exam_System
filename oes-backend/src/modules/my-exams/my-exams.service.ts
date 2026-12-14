import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { examCycleOf } from '../certificates/index.js';
import {
  DEFAULT_RESULT_DOWNLOAD_ENABLED,
  RESULT_DOWNLOAD_SETTING,
} from '../system-settings/index.js';

import {
  type ExamFilters,
  MyExamsRepository,
  type PastRow,
  type StudentKey,
  type UpcomingRow,
} from './my-exams.repository.js';
import {
  buildCalendar,
  calendarFileName,
  cycleStartYear,
  decimal,
  type EligibilityFacts,
  type MyExamsTab,
  qualificationOf,
  registrationStatusOf,
  resultStatusOf,
  upcomingState,
  zonedDate,
  zonedTime,
} from './my-exams.rules.js';
import type { MyExamsDto, MyExamsQuery, PastExamDto, UpcomingExamDto } from './my-exams.schemas.js';

export interface MyExamsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly settings: TenantSettingsProvider;
  /** The organization's time zone: dates, times and the calendar event are shown in it. */
  readonly timeZone: string;
  /**
   * The start checks of one exam for the signed-in student: exactly what
   * `GET /student/exams/:examId/eligibility` answers and `POST /start` re-runs.
   */
  readonly eligibility: (principal: Principal, examId: string) => Promise<EligibilityFacts>;
  readonly now?: () => Date;
}

export interface CalendarFile {
  readonly fileName: string;
  readonly body: string;
}

/** How many eligibility evaluations run at once (each is a handful of indexed reads). */
const ELIGIBILITY_CONCURRENCY = 4;

async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const levelKey = (code: string) =>
  code
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');

/**
 * The student's "My Exams" page (docs/my-exams-api.md): upcoming and past exams, and the
 * calendar file of an upcoming exam. The signed-in session is the student; nothing the browser
 * sends selects whose exams these are. Upcoming states come from the exam-attempts checks (the
 * same ones `POST /start` enforces), so the page and the start can never disagree.
 */
export class MyExamsService {
  constructor(private readonly deps: MyExamsDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private async student(repository: MyExamsRepository, principal: Principal): Promise<StudentKey> {
    const student = await repository.findStudent(principal.userId);
    if (!student) throw AppError.forbidden();
    return { id: student.user_id, organizationId: student.organization_id };
  }

  /** The cycle label's bounds in the organization's zone (April 1 to April 1). */
  private filtersOf(query: MyExamsQuery): ExamFilters {
    let cycle: ExamFilters['cycle'];
    if (query.examCycle) {
      const start = cycleStartYear(query.examCycle);
      if (start === null) {
        throw new AppError('VALIDATION_FAILED', {
          details: [{ field: 'examCycle', issue: 'examCycle must look like 2026-27' }],
        });
      }
      cycle = { from: this.zonedMidnight(start, 4, 1), to: this.zonedMidnight(start + 1, 4, 1) };
    }
    return {
      ...(query.level ? { level: query.level } : {}),
      ...(cycle ? { cycle } : {}),
      ...(query.q ? { q: query.q } : {}),
    };
  }

  /** Midnight of a calendar day in the organization's zone, as an instant. */
  private zonedMidnight(year: number, month: number, day: number): Date {
    const guess = new Date(Date.UTC(year, month - 1, day));
    const local = zonedDate(guess, this.deps.timeZone);
    const time = zonedTime(guess, this.deps.timeZone);
    const asUtc = Date.parse(`${local}T${time}Z`);
    return new Date(guess.getTime() - (asUtc - guess.getTime()));
  }

  async list(principal: Principal, query: MyExamsQuery): Promise<MyExamsDto> {
    const repository = new MyExamsRepository(this.deps.db);
    const student = await this.student(repository, principal);
    const now = this.now();
    const filters = this.filtersOf(query);
    const page = { limit: query.limit, offset: (query.page - 1) * query.limit };
    const tabs: readonly MyExamsTab[] = query.tab ? [query.tab] : ['upcoming', 'past'];
    const pagination = (total: number) => ({
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    });

    const [upcoming, past, filterOptions] = await Promise.all([
      tabs.includes('upcoming')
        ? Promise.all([
            repository.countUpcoming(student, now, filters),
            repository.listUpcoming(student, now, filters, page),
          ]).then(async ([total, rows]) => ({
            items: await mapLimited(rows, ELIGIBILITY_CONCURRENCY, (row) =>
              this.upcomingItem(principal, row),
            ),
            pagination: pagination(total),
          }))
        : undefined,
      tabs.includes('past')
        ? Promise.all([
            repository.countPast(student, now, filters),
            repository.listPast(student, now, filters, page),
            this.downloadEnabled(student.organizationId),
          ]).then(([total, rows, downloads]) => ({
            items: rows.map((row) => this.pastItem(row, downloads)),
            pagination: pagination(total),
          }))
        : undefined,
      this.filterOptions(repository, student),
    ]);

    return {
      serverTime: now.toISOString(),
      timezone: this.deps.timeZone,
      ...(upcoming ? { upcoming } : {}),
      ...(past ? { past } : {}),
      filters: filterOptions,
    };
  }

  private async upcomingItem(principal: Principal, row: UpcomingRow): Promise<UpcomingExamDto> {
    const zone = this.deps.timeZone;
    const startAt = row.slot_starts_at ?? row.starts_at;
    const endAt =
      row.slot_ends_at && row.slot_ends_at.getTime() < row.ends_at.getTime()
        ? row.slot_ends_at
        : row.ends_at;
    const state = upcomingState(await this.deps.eligibility(principal, row.exam_id));
    return {
      examId: row.exam_id,
      examName: row.title,
      level: levelKey(row.level_code),
      levelName: row.level_name,
      examDate: zonedDate(startAt, zone),
      startTime: zonedTime(startAt, zone),
      endTime: zonedTime(endAt, zone),
      timezone: zone,
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      durationMinutes: row.duration_minutes,
      slotLabel: row.slot_starts_at ? row.slot_label : null,
      status: state.status,
      registrationStatus: registrationStatusOf(row.registration_status),
      eligibilityStatus: state.eligibilityStatus,
      canStart: state.canStart,
      action: state.action,
      attemptId: state.attemptId,
      message: state.message,
    };
  }

  private pastItem(row: PastRow, downloads: boolean): PastExamDto {
    const published = row.result_published;
    const resultStatus = resultStatusOf({ attemptStatus: row.attempt_status, published });
    return {
      examId: row.exam_id,
      attemptId: row.attempt_id,
      attemptNumber: row.attempt_number,
      examName: row.title,
      level: levelKey(row.level_code),
      levelName: row.level_name,
      examDate: row.sat_at ? zonedDate(row.sat_at, this.deps.timeZone) : null,
      submittedAt: row.submitted_at?.toISOString() ?? null,
      // Defence in depth: the query already returns nothing unpublished.
      score: published ? decimal(row.score) : null,
      totalMarks: published ? decimal(row.maximum_marks) : null,
      percentage: published ? decimal(row.percentage) : null,
      resultStatus,
      qualificationStatus: published ? qualificationOf(row.qualification_status) : null,
      hasResult: published && row.attempt_id !== null,
      hasScorecard: published && row.attempt_id !== null && downloads,
    };
  }

  private async downloadEnabled(organizationId: string): Promise<boolean> {
    const stored = await this.deps.settings.get(
      { organizationId },
      RESULT_DOWNLOAD_SETTING.key,
      RESULT_DOWNLOAD_SETTING.schema,
    );
    return stored ?? DEFAULT_RESULT_DOWNLOAD_ENABLED;
  }

  private async filterOptions(
    repository: MyExamsRepository,
    student: StudentKey,
  ): Promise<MyExamsDto['filters']> {
    const [levels, starts] = await Promise.all([
      repository.levels(student.organizationId),
      repository.linkedExamStarts(student),
    ]);
    const cycles = new Set<string>();
    for (const at of starts) {
      const cycle = examCycleOf(at, this.deps.timeZone);
      if (cycle) cycles.add(cycle);
    }
    return {
      levels: levels.map((level) => ({ level: levelKey(level.code), levelName: level.name })),
      examCycles: [...cycles].sort().reverse(),
    };
  }

  /**
   * `GET /:examId/calendar`: an iCalendar event of an upcoming exam the student may see. 404 for
   * an exam that is unknown, of another organization, a draft, or not theirs (no existence
   * leak); 409 EXAM_NOT_UPCOMING once the student's window has closed or the exam is cancelled.
   */
  async calendar(principal: Principal, examId: string): Promise<CalendarFile> {
    const repository = new MyExamsRepository(this.deps.db);
    const student = await this.student(repository, principal);
    const now = this.now();
    const exam = await repository.calendarExam(student, examId, now);
    if (!exam) throw AppError.notFound('exam');
    const startAt = exam.slot_starts_at ?? exam.starts_at;
    const examEnd = exam.ends_at;
    const endAt =
      exam.slot_ends_at && examEnd && exam.slot_ends_at.getTime() < examEnd.getTime()
        ? exam.slot_ends_at
        : examEnd;
    if (exam.status !== 'PUBLISHED' || !startAt || !endAt || endAt.getTime() <= now.getTime()) {
      throw new AppError('EXAM_NOT_UPCOMING');
    }
    const body = buildCalendar({
      examId: exam.exam_id,
      studentId: student.id,
      examName: exam.title,
      levelName: exam.level_name,
      description: exam.description,
      startAt,
      endAt,
      timeZone: this.deps.timeZone,
      location:
        exam.level_sequence >= 3
          ? 'In person: see your admit card for the venue'
          : 'Online: Online Examination System (Student Portal > My Exams)',
      updatedAt: exam.updated_at,
      sequence: exam.config_version,
      now,
    });
    await this.deps.audit.record({
      action: 'my-exams.calendar.downloaded',
      outcome: 'success',
      resource: { type: 'exam', id: exam.exam_id },
    });
    return { fileName: calendarFileName(exam.level_name, exam.title), body };
  }
}
