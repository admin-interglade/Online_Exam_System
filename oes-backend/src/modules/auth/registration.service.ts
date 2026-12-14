import type { Kysely } from 'kysely';

import { ROLES } from '../../common/constants/roles.js';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { PASSWORD_POLICY, type PasswordHasher } from '../../common/security/password.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { SchoolsService } from '../schools/index.js';
import { StudentCategoriesService } from '../student-categories/index.js';

import { resolveAgeAsOf } from './age-basis.js';
import type {
  RegisterStudentBody,
  RegistrationOptionsDto,
  RegistrationResultDto,
} from './auth.schemas.js';
import { RegistrationRepository } from './registration.repository.js';
import {
  AGE_RANGE,
  checkDateOfBirth,
  DATE_OF_BIRTH_MESSAGES,
  GENDER_LABELS,
  GENDERS,
  GRADES,
  normalizeMobile,
  todayInTimeZone,
} from './registration.rules.js';

export interface RegistrationServiceDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly passwordHasher: PasswordHasher;
  /** Organization self-registered students join; `null` keeps registration closed. */
  readonly organizationId: string | null;
  /** Injectable clock, so age rules are testable. */
  readonly now?: () => Date;
}

export const DUPLICATE_MESSAGES = {
  email: 'An account with this email address already exists.',
  mobile: 'An account with this mobile number already exists.',
} as const;

const UNIQUE_CONSTRAINT_FIELDS: Readonly<Record<string, keyof typeof DUPLICATE_MESSAGES>> = {
  uq_users_email: 'email',
  uq_users_mobile: 'mobile',
};

function duplicateError(fields: readonly (keyof typeof DUPLICATE_MESSAGES)[]): AppError {
  return new AppError('CONFLICT', {
    message: 'An account with these details already exists.',
    details: fields.map((field) => ({ field: `body.${field}`, issue: DUPLICATE_MESSAGES[field] })),
  });
}

/**
 * Student self-registration (OES-33). Server-side checks are authoritative: the client's
 * validation, age and any category guess are never trusted.
 */
export class RegistrationService {
  private readonly schools: SchoolsService;
  private readonly categories = new StudentCategoriesService();

  constructor(private readonly deps: RegistrationServiceDeps) {
    this.schools = new SchoolsService(deps.db);
  }

  private requireOrganization(): string {
    if (!this.deps.organizationId) {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'Registration is not open yet. Please try again later.',
      });
    }
    return this.deps.organizationId;
  }

  async getOptions(): Promise<RegistrationOptionsDto> {
    const organizationId = this.requireOrganization();
    return {
      schools: await this.schools.listActiveOptions(organizationId),
      grades: GRADES.map((grade) => ({ value: grade, label: `Grade ${grade}` })),
      genders: GENDERS.map((gender) => ({ value: gender, label: GENDER_LABELS[gender] })),
      ageRange: { min: AGE_RANGE.min, max: AGE_RANGE.max },
      ageAsOf: await resolveAgeAsOf(this.deps.db, organizationId, todayInTimeZone(this.now())),
      passwordPolicy: {
        minLength: PASSWORD_POLICY.minLength,
        maxLength: PASSWORD_POLICY.maxLength,
      },
    };
  }

  async register(input: RegisterStudentBody): Promise<RegistrationResultDto> {
    const organizationId = this.requireOrganization();
    const email = input.email;
    const mobile = normalizeMobile(input.mobile);
    const schoolId = input.schoolId ?? null;

    // 1. Field rules the request schema cannot check alone.
    const problems: ErrorDetail[] = [];
    const today = todayInTimeZone(this.now());
    const asOf = await resolveAgeAsOf(this.deps.db, organizationId, today);
    const dob = checkDateOfBirth(input.dateOfBirth, today, asOf);
    if (!dob.ok) {
      problems.push({ field: 'body.dateOfBirth', issue: DATE_OF_BIRTH_MESSAGES[dob.issue] });
    }
    if (schoolId && !(await this.schools.isActiveSchool(organizationId, schoolId))) {
      problems.push({ field: 'body.schoolId', issue: 'Select a school from the list.' });
    }
    if (problems.length > 0 || !dob.ok) throw AppError.validation(problems);

    // 2. Duplicates, reported per field. The unique constraints below close the race window.
    const taken = await new RegistrationRepository(this.deps.db).findTakenIdentifiers(
      email,
      mobile,
    );
    const duplicates = (['email', 'mobile'] as const).filter((field) =>
      field === 'email' ? taken.emailTaken : taken.mobileTaken,
    );
    if (duplicates.length > 0) throw duplicateError(duplicates);

    // 3. Hash outside the transaction: it is deliberately slow and needs no locks.
    const passwordHash = await this.deps.passwordHasher.hash(input.password);

    // 4. Account, profile and category assignment commit together or not at all.
    const result = await this.createAccount({
      organizationId,
      schoolId,
      email,
      mobile,
      passwordHash,
      age: dob.age,
      input,
    });

    getMetrics().increment(M.registration);
    await this.deps.audit.record({
      action: 'auth.student.registered',
      outcome: 'success',
      actor: { type: 'user', id: result.accountId },
      tenant: { organizationId, schoolId },
      resource: { type: 'user', id: result.accountId },
      metadata: { categoryStatus: result.category.status },
    });
    return result;
  }

  private async createAccount(values: {
    organizationId: string;
    schoolId: string | null;
    email: string;
    mobile: string;
    passwordHash: string;
    age: number;
    input: RegisterStudentBody;
  }): Promise<RegistrationResultDto> {
    const { organizationId, schoolId, input } = values;
    try {
      return await withTransaction(this.deps.db, async (trx) => {
        // Re-check inside the transaction: the school may have been deactivated meanwhile.
        if (schoolId && !(await this.schools.isActiveSchool(organizationId, schoolId, trx))) {
          throw AppError.validation([
            { field: 'body.schoolId', issue: 'Select a school from the list.' },
          ]);
        }
        const category = await this.categories.resolve(
          trx,
          organizationId,
          values.age,
          input.grade,
        );
        const repository = new RegistrationRepository(trx);
        const user = await repository.createUser({
          organization_id: organizationId,
          school_id: schoolId,
          email: values.email,
          mobile: values.mobile,
          password_hash: values.passwordHash,
          status: 'PENDING_PAYMENT',
        });
        await repository.assignRole(user.id, ROLES.STUDENT);
        await repository.createStudentProfile({
          user_id: user.id,
          organization_id: organizationId,
          school_id: schoolId,
          school_name_other: schoolId ? null : (input.schoolNameOther ?? null),
          full_name: input.name,
          date_of_birth: input.dateOfBirth,
          age_at_registration: values.age,
          grade: input.grade,
          gender: input.gender,
          parent_guardian_name: input.parentGuardianName,
          address: input.address,
          category_id: category.status === 'ASSIGNED' ? category.category.id : null,
          category_status: category.status,
          category_review_reason: category.status === 'PENDING_REVIEW' ? category.reason : null,
        });
        return {
          accountId: user.id,
          status: 'PENDING_PAYMENT' as const,
          category:
            category.status === 'ASSIGNED'
              ? { status: 'ASSIGNED' as const, ...category.category }
              : { status: 'PENDING_REVIEW' as const, id: null, name: null },
        };
      });
    } catch (error: unknown) {
      const constraint = uniqueViolationConstraint(error);
      const field = constraint === null ? undefined : UNIQUE_CONSTRAINT_FIELDS[constraint];
      if (field) throw duplicateError([field]);
      throw error;
    }
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
