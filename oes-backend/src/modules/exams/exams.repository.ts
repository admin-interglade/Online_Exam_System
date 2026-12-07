import type { DbExecutor } from '../../database/transaction.js';

import { PUBLIC_SOURCE_STATUSES, type PublicExamStatus } from './public-schedule.js';

export interface PublicScheduleFilter {
  readonly levelId?: string;
  readonly levelCode?: string;
  readonly categoryId?: string;
  readonly categoryCode?: string;
  /** Without a status filter, completed exams are left out ("upcoming" calendar). */
  readonly status?: PublicExamStatus;
}

/** Read-only queries for published exams. Every query is scoped to one organization. */
export class ExamsRepository {
  constructor(private readonly db: DbExecutor) {}

  private publicSchedules(organizationId: string, filter: PublicScheduleFilter, now: Date) {
    let query = this.db
      .selectFrom('exams')
      .innerJoin('exam_levels', 'exam_levels.id', 'exams.exam_level_id')
      .innerJoin('student_categories', 'student_categories.id', 'exams.category_id')
      .where('exams.organization_id', '=', organizationId)
      .where('exams.status', 'in', [...PUBLIC_SOURCE_STATUSES])
      .where('exams.registration_closes_at', 'is not', null)
      .where('exams.starts_at', 'is not', null)
      .where('exams.ends_at', 'is not', null);
    if (filter.levelId) query = query.where('exam_levels.id', '=', filter.levelId);
    if (filter.levelCode) query = query.where('exam_levels.code', '=', filter.levelCode);
    if (filter.categoryId) query = query.where('student_categories.id', '=', filter.categoryId);
    if (filter.categoryCode) {
      query = query.where('student_categories.code', '=', filter.categoryCode);
    }
    // The same rules as `publicExamStatus`, expressed in SQL so pagination counts are right.
    switch (filter.status) {
      case 'completed':
        return query.where('exams.ends_at', '<=', now);
      case 'registration-closed':
        return query
          .where('exams.ends_at', '>', now)
          .where((eb) =>
            eb.or([
              eb('exams.status', '=', 'CLOSED'),
              eb('exams.registration_closes_at', '<=', now),
            ]),
          );
      case 'upcoming':
        return query
          .where('exams.ends_at', '>', now)
          .where('exams.status', '=', 'PUBLISHED')
          .where('exams.registration_closes_at', '>', now)
          .where('exams.registration_opens_at', '>', now);
      case 'registration-open':
        return query
          .where('exams.ends_at', '>', now)
          .where('exams.status', '=', 'PUBLISHED')
          .where('exams.registration_closes_at', '>', now)
          .where((eb) =>
            eb.or([
              eb('exams.registration_opens_at', 'is', null),
              eb('exams.registration_opens_at', '<=', now),
            ]),
          );
      default:
        return query.where('exams.ends_at', '>', now);
    }
  }

  async listPublicSchedules(
    organizationId: string,
    filter: PublicScheduleFilter,
    now: Date,
    page: { limit: number; offset: number },
  ) {
    const [rows, count] = await Promise.all([
      this.publicSchedules(organizationId, filter, now)
        .select([
          'exams.id',
          'exams.title',
          'exams.status',
          'exams.category_id',
          'exams.registration_opens_at',
          'exams.registration_closes_at',
          'exams.starts_at',
          'exams.ends_at',
          'exam_levels.id as level_id',
          'exam_levels.name as level_name',
          'student_categories.name as category_name',
        ])
        .orderBy('exams.starts_at')
        .orderBy('exams.id')
        .limit(page.limit)
        .offset(page.offset)
        .execute(),
      this.publicSchedules(organizationId, filter, now)
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(count.total) };
  }

  /** A public exam by id (any public status), for eligibility checks. */
  findPublicExam(organizationId: string, id: string) {
    return this.db
      .selectFrom('exams')
      .innerJoin('student_categories', 'student_categories.id', 'exams.category_id')
      .select([
        'exams.id',
        'exams.title',
        'exams.status',
        'exams.category_id',
        'exams.age_min',
        'exams.age_max',
        'exams.registration_opens_at',
        'exams.registration_closes_at',
        'exams.starts_at',
        'exams.ends_at',
        'student_categories.name as category_name',
      ])
      .where('exams.organization_id', '=', organizationId)
      .where('exams.id', '=', id)
      .where('exams.status', 'in', [...PUBLIC_SOURCE_STATUSES])
      .executeTakeFirst();
  }
}
