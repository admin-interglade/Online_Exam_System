import {
  buildPageMeta,
  type PaginationQuery,
  toLimitOffset,
} from '../../common/http/pagination.js';
import type { DbExecutor } from '../../database/transaction.js';

import { ExamsRepository, type PublicScheduleFilter } from './exams.repository.js';
import { type PublicExamStatus, publicExamStatus } from './public-schedule.js';

export interface PublicExamSchedule {
  readonly id: string;
  readonly name: string;
  readonly published: true;
  readonly level: { readonly id: string; readonly name: string };
  readonly categories: readonly { readonly id: string; readonly name: string }[];
  readonly examStartsAt: string;
  readonly examEndsAt: string;
  readonly registrationOpensAt: string | null;
  readonly registrationClosesAt: string;
  readonly status: PublicExamStatus;
}

export interface PublicExamRef {
  readonly id: string;
  readonly name: string;
  readonly categoryId: string;
  readonly categoryName: string;
  /** The exam's own age limits (R20-R22); null when only its category's range applies. */
  readonly minAge: number | null;
  readonly maxAge: number | null;
  readonly status: PublicExamStatus;
}

/**
 * Read-only exam lookups for the public website. Exam management (create, schedule, publish)
 * belongs to a later Portal Admin ticket.
 */
export class ExamsService {
  constructor(private readonly db: DbExecutor) {}

  /** Published schedules only, with server-computed public status, earliest first. */
  async listPublicSchedules(
    organizationId: string,
    filter: PublicScheduleFilter,
    query: PaginationQuery,
    now: Date,
  ) {
    const { rows, total } = await new ExamsRepository(this.db).listPublicSchedules(
      organizationId,
      filter,
      now,
      toLimitOffset(query),
    );
    const items: PublicExamSchedule[] = [];
    for (const row of rows) {
      const status = publicExamStatus(row, now);
      // The query already requires these; the checks keep the types honest.
      if (!status || !row.starts_at || !row.ends_at || !row.registration_closes_at) continue;
      items.push({
        id: row.id,
        name: row.title,
        published: true,
        level: { id: row.level_id, name: row.level_name },
        categories: [{ id: row.category_id, name: row.category_name }],
        examStartsAt: row.starts_at.toISOString(),
        examEndsAt: row.ends_at.toISOString(),
        registrationOpensAt: row.registration_opens_at?.toISOString() ?? null,
        registrationClosesAt: row.registration_closes_at.toISOString(),
        status,
      });
    }
    return { items, pagination: buildPageMeta(query, total) };
  }

  /** A public (published, scheduled) exam, or `null`. */
  async findPublicExam(
    organizationId: string,
    id: string,
    now: Date,
  ): Promise<PublicExamRef | null> {
    const row = await new ExamsRepository(this.db).findPublicExam(organizationId, id);
    const status = row ? publicExamStatus(row, now) : null;
    if (!row || !status) return null;
    return {
      id: row.id,
      name: row.title,
      categoryId: row.category_id,
      categoryName: row.category_name,
      minAge: row.age_min,
      maxAge: row.age_max,
      status,
    };
  }
}
