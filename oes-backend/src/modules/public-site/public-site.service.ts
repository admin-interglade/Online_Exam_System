import type { Kysely } from 'kysely';
import { z } from 'zod';

import { AppError } from '../../common/errors/app-error.js';
import type { AppConfig } from '../../config/index.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import {
  AGE_RANGE,
  checkDateOfBirth,
  DATE_OF_BIRTH_MESSAGES,
  GRADES,
  resolveAgeAsOf,
  todayInTimeZone,
} from '../auth/index.js';
import { ExamsService, type PublicScheduleFilter } from '../exams/index.js';
import { StudentCategoriesService } from '../student-categories/index.js';
import { REGISTRATION_FEE_SETTING } from '../system-settings/index.js';

import type {
  EligibilityCheckBody,
  EligibilityResultDto,
  ExamSchedulesQuery,
} from './public-site.schemas.js';

/** Upper bound on exams offered in the eligibility form. */
const MAX_ELIGIBILITY_EXAMS = 100;
const UUID = z.uuid();

const gradeLabel = (grade: number) => `Grade ${String(grade)}`;

/**
 * Read-only data for the public website (OES-29, OES-31). Everything comes from backend
 * configuration and published exams; nothing here needs or reveals a signed-in user.
 * When no organization is published (PUBLIC_SITE_ORGANIZATION_ID unset), lists are empty and
 * the fee is `null`, which the frontend shows as "not yet published".
 */
export class PublicSiteService {
  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly config: AppConfig;
      readonly tenantSettings: TenantSettingsProvider;
      readonly now?: () => Date;
    },
  ) {}

  private get organizationId() {
    return this.deps.config.publicSite.organizationId;
  }

  private now() {
    return this.deps.now?.() ?? new Date();
  }

  /** Student self-registration is open (an organization accepts it). */
  private get registrationOpen() {
    const registrationOrg = this.deps.config.auth.registration.organizationId;
    return registrationOrg !== null && registrationOrg === this.organizationId;
  }

  /** Only the allowlisted fee setting is read; nothing else from configuration is exposed. */
  async registrationFee() {
    const organizationId = this.organizationId;
    if (!organizationId) return null;
    const fee = await this.deps.tenantSettings.get(
      { organizationId },
      REGISTRATION_FEE_SETTING.key,
      REGISTRATION_FEE_SETTING.schema,
    );
    return fee ? { amount: fee.amount, currency: fee.currency } : null;
  }

  async categories() {
    const organizationId = this.organizationId;
    if (!organizationId) return [];
    return new StudentCategoriesService().listPublic(this.deps.db, organizationId);
  }

  async examSchedules(query: ExamSchedulesQuery) {
    const page = { page: query.page, pageSize: query.limit ?? query.pageSize };
    const organizationId = this.organizationId;
    if (!organizationId) {
      return { items: [], pagination: { ...page, totalItems: 0, totalPages: 0 } };
    }
    const filter: PublicScheduleFilter = {
      ...(query.level &&
        (UUID.safeParse(query.level).success
          ? { levelId: query.level }
          : { levelCode: query.level })),
      ...(query.category &&
        (UUID.safeParse(query.category).success
          ? { categoryId: query.category }
          : { categoryCode: query.category })),
      ...(query.status ? { status: query.status } : {}),
    };
    const result = await new ExamsService(this.deps.db).listPublicSchedules(
      organizationId,
      filter,
      page,
      this.now(),
    );
    const { timeZone } = this.deps.config.publicSite;
    return {
      items: result.items.map((item) => ({
        ...item,
        categories: [...item.categories],
        timeZone,
        canRegister: item.status === 'registration-open' && this.registrationOpen,
      })),
      pagination: result.pagination,
    };
  }

  async eligibilityOptions() {
    const organizationId = this.organizationId;
    const grades = GRADES.map((grade) => ({ id: String(grade), name: gradeLabel(grade) }));
    if (!organizationId) return { grades, examSpecific: false, exams: [] };
    const open = await new ExamsService(this.deps.db).listPublicSchedules(
      organizationId,
      {},
      { page: 1, pageSize: MAX_ELIGIBILITY_EXAMS },
      this.now(),
    );
    return {
      grades,
      // Categories are organization-wide; choosing an exam only narrows the answer.
      examSpecific: false,
      exams: open.items.map((exam) => ({ id: exam.id, name: exam.name })),
    };
  }

  /**
   * Computes eligibility on the server: age from the date of birth on the age cut-off date (today
   * in the public time zone when none is set), then the configured category rules (`StudentCategoriesService`, the
   * same rules registration uses). A category is never guessed.
   */
  async checkEligibility(body: EligibilityCheckBody): Promise<EligibilityResultDto> {
    const grade = Number(body.gradeId);
    if (!/^\d{1,2}$/.test(body.gradeId) || !GRADES.includes(grade)) {
      throw AppError.validation([{ field: 'gradeId', issue: 'is not a supported grade' }]);
    }
    const today = todayInTimeZone(this.now(), this.deps.config.publicSite.timeZone);
    if (body.dateOfBirth > today) {
      throw AppError.validation([
        { field: 'dateOfBirth', issue: DATE_OF_BIRTH_MESSAGES.IN_FUTURE },
      ]);
    }

    const organizationId = this.organizationId;
    if (!organizationId) throw new AppError('SERVICE_UNAVAILABLE');
    const dob = checkDateOfBirth(
      body.dateOfBirth,
      today,
      await resolveAgeAsOf(this.deps.db, organizationId, today),
    );

    const exam = body.examId
      ? await new ExamsService(this.deps.db).findPublicExam(organizationId, body.examId, this.now())
      : null;
    if (body.examId && (!exam || exam.status === 'completed')) {
      throw AppError.validation([{ field: 'examId', issue: 'is not an exam open to the public' }]);
    }

    const notEligible = (explanation: string): EligibilityResultDto => ({
      outcome: 'not-eligible',
      category: null,
      explanation,
      nextSteps: [],
      canRegister: false,
    });
    if (!dob.ok) {
      return notEligible(
        `The program is for students aged ${String(AGE_RANGE.min)} to ${String(AGE_RANGE.max)}.`,
      );
    }

    const resolution = await new StudentCategoriesService().resolve(
      this.deps.db,
      organizationId,
      dob.age,
      grade,
    );
    const details = `age ${String(dob.age)} in ${gradeLabel(grade)}`;
    if (resolution.status === 'PENDING_REVIEW') {
      return {
        outcome: 'no-category',
        category: null,
        explanation:
          resolution.reason === 'NO_MATCHING_CATEGORY'
            ? `No category is configured for ${details}.`
            : `More than one category could apply to ${details}. The organization confirms the category after you register.`,
        nextSteps: ['Contact the organization if you think this is wrong.'],
        canRegister: false,
      };
    }

    const { category } = resolution;
    if (exam && exam.categoryId !== category.id) {
      return notEligible(
        `${exam.name} is for ${exam.categoryName}; students of ${details} are in ${category.name}.`,
      );
    }
    if (
      exam?.minAge != null &&
      exam.maxAge != null &&
      (dob.age < exam.minAge || dob.age > exam.maxAge)
    ) {
      return notEligible(
        `${exam.name} is for ages ${String(exam.minAge)} to ${String(exam.maxAge)}; this student is ${String(dob.age)}.`,
      );
    }
    const canRegister =
      this.registrationOpen && (exam ? exam.status === 'registration-open' : true);
    return {
      outcome: 'eligible',
      category: { id: category.id, name: category.name, description: category.appliesTo },
      explanation: `Students of ${details} are in ${category.name}.`,
      nextSteps: canRegister
        ? ['Create your student account to register.']
        : ['Registration is not open right now. Check the exam calendar for dates.'],
      canRegister,
    };
  }
}
