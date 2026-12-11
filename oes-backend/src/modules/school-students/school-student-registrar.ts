import type { Kysely } from 'kysely';
import type { Logger } from 'pino';
import type { z } from 'zod';

import type { PasswordHasher } from '../../common/security/password.js';
import { generateOpaqueToken } from '../../common/security/tokens.js';
import type { AppConfig } from '../../config/index.js';
import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';
import type { Integrations } from '../../integrations/index.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import {
  AccountInvitationsRepository,
  checkDateOfBirth,
  DATE_OF_BIRTH_MESSAGES,
  FIELD_LIMITS,
  generateInvitationToken,
  hashInvitationToken,
  normalizeMobile,
} from '../auth/index.js';
import { StudentCategoriesService } from '../student-categories/index.js';

import type { SchoolScope } from './school-students.repository.js';
import { SchoolStudentsRepository } from './school-students.repository.js';
import { initialConsentStatus } from './school-students.rules.js';
import { type StudentFields, studentFieldsSchema } from './school-students.schemas.js';
import type {
  ConsentStatus,
  DeliveryStatus,
  RegistrationSource,
} from './school-students.tables.js';

/**
 * Creating a student for a school (ADR 0013). One code path for the single registration form
 * and every bulk-upload row, so both apply the self-registration field rules (OES-33), the same
 * duplicate checks, the same category assignment and the same activation and consent handling.
 */

export type FieldIssueCode =
  | 'MISSING_FIELD'
  | 'INVALID_VALUE'
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'INVALID_DOB'
  | 'AGE_OUT_OF_RANGE'
  | 'INVALID_GRADE'
  | 'INVALID_GENDER'
  | 'INVALID_EMAIL'
  | 'INVALID_MOBILE'
  | 'DUPLICATE_EMAIL'
  | 'DUPLICATE_MOBILE'
  | 'DUPLICATE_EMAIL_IN_FILE'
  | 'DUPLICATE_MOBILE_IN_FILE'
  | 'CATEGORY_NOT_FOUND'
  | 'CATEGORY_AMBIGUOUS';

export type StudentField = keyof StudentFields;

export interface FieldIssue {
  /** The student field, or `category` / `row` for issues not tied to one input. */
  readonly field: StudentField | 'category' | 'row';
  readonly code: FieldIssueCode;
  readonly message: string;
}

export const FIELD_LABELS: Readonly<Record<StudentField, string>> = {
  name: 'Student name',
  dateOfBirth: 'Date of birth',
  grade: 'Grade',
  gender: 'Gender',
  parentGuardianName: 'Parent or guardian name',
  email: 'Email',
  mobile: 'Mobile number',
  address: 'Address',
  guardianEmail: 'Guardian email',
  guardianMobile: 'Guardian mobile number',
};

const FORMAT_CODES: Partial<Record<StudentField, FieldIssueCode>> = {
  dateOfBirth: 'INVALID_DOB',
  grade: 'INVALID_GRADE',
  gender: 'INVALID_GENDER',
  email: 'INVALID_EMAIL',
  guardianEmail: 'INVALID_EMAIL',
  mobile: 'INVALID_MOBILE',
  guardianMobile: 'INVALID_MOBILE',
};

function issueMessage(field: StudentField, code: FieldIssueCode): string {
  const label = FIELD_LABELS[field];
  switch (code) {
    case 'MISSING_FIELD':
      return `${label} is required.`;
    case 'TOO_SHORT':
      return `${label} must be at least ${String(FIELD_LIMITS.nameMin)} characters.`;
    case 'TOO_LONG':
      return `${label} is too long.`;
    case 'INVALID_DOB':
      return 'Date of birth must be a real date in the format YYYY-MM-DD.';
    case 'INVALID_GRADE':
      return 'Grade must be a whole number from 1 to 12.';
    case 'INVALID_GENDER':
      return 'Gender must be MALE, FEMALE, OTHER or PREFER_NOT_TO_SAY.';
    case 'INVALID_EMAIL':
      return `${label} must be a valid email address, like name@example.com.`;
    case 'INVALID_MOBILE':
      return `${label} must have ${String(FIELD_LIMITS.mobileDigitsMin)} to ${String(FIELD_LIMITS.mobileDigitsMax)} digits, optionally starting with +.`;
    default:
      return `${label} is not valid.`;
  }
}

/** zod issues on student fields → codes and messages that say what to correct. */
export function toFieldIssues(error: z.ZodError, input: Record<string, unknown>): FieldIssue[] {
  const seen = new Set<string>();
  const issues: FieldIssue[] = [];
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key !== 'string' || !(key in FIELD_LABELS) || seen.has(key)) continue;
    seen.add(key);
    const field = key as StudentField;
    const raw = input[field];
    let code: FieldIssueCode;
    if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      code = 'MISSING_FIELD';
    } else if (FORMAT_CODES[field]) {
      code = FORMAT_CODES[field];
    } else if (issue.code === 'too_small') {
      code = 'TOO_SHORT';
    } else if (issue.code === 'too_big') {
      code = 'TOO_LONG';
    } else {
      code = 'INVALID_VALUE';
    }
    issues.push({ field, code, message: issueMessage(field, code) });
  }
  return issues;
}

export type CheckedStudent =
  | { readonly ok: true; readonly fields: StudentFields; readonly age: number }
  | { readonly ok: false; readonly issues: FieldIssue[] };

/**
 * Validates one student's details exactly like self-registration: field formats and lengths,
 * then the date of birth against `today` and the allowed age range, the age counted on `asOf`
 * (the age cut-off date; today when none is set). Mobile numbers come back normalized (the
 * stored, unique form).
 */
export function checkStudentFields(
  input: Record<string, unknown>,
  today: string,
  asOf: string = today,
): CheckedStudent {
  const parsed = studentFieldsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: toFieldIssues(parsed.error, input) };
  const dob = checkDateOfBirth(parsed.data.dateOfBirth, today, asOf);
  if (!dob.ok) {
    return {
      ok: false,
      issues: [
        {
          field: 'dateOfBirth',
          code: dob.issue === 'IN_FUTURE' ? 'INVALID_DOB' : 'AGE_OUT_OF_RANGE',
          message: DATE_OF_BIRTH_MESSAGES[dob.issue],
        },
      ],
    };
  }
  const fields: StudentFields = {
    ...parsed.data,
    mobile: normalizeMobile(parsed.data.mobile),
    guardianMobile:
      parsed.data.guardianMobile == null ? null : normalizeMobile(parsed.data.guardianMobile),
    guardianEmail: parsed.data.guardianEmail ?? null,
  };
  return { ok: true, fields, age: dob.age };
}

export const DUPLICATE_MESSAGES = {
  email: 'An account with this email address already exists.',
  mobile: 'An account with this mobile number already exists.',
} as const;

export interface RegistrarDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly integrations: Pick<Integrations, 'email' | 'sms'>;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth'>;
  readonly logger: Logger;
  readonly now?: () => Date;
}

export interface SchoolContext extends SchoolScope {
  readonly schoolName: string;
  readonly actorId: string;
}

export interface CreatedStudent {
  readonly studentId: string;
  readonly name: string;
  readonly email: string;
  readonly mobile: string;
  readonly category:
    | { readonly status: 'ASSIGNED'; readonly id: string; readonly name: string }
    | { readonly status: 'PENDING_REVIEW'; readonly reason: string };
  readonly consentStatus: ConsentStatus;
  /** The activation token, held only in memory until it is sent. */
  readonly token: string;
  readonly expiresAt: Date;
}

export interface ActivationDelivery {
  readonly email: DeliveryStatus;
  readonly sms: DeliveryStatus;
}

/** Hash stored until activation: of a random secret nobody holds, computed once per process. */
let placeholderHash: Promise<string> | undefined;

export class SchoolStudentRegistrar {
  private readonly categories = new StudentCategoriesService();

  constructor(private readonly deps: RegistrarDeps) {}

  /**
   * Creates one student inside the caller's transaction. The category is resolved with the same
   * rules as self-registration; consent starts PENDING for minors. Nothing is sent here.
   */
  async create(
    trx: DbExecutor,
    context: SchoolContext,
    student: { fields: StudentFields; age: number },
    origin: {
      source: RegistrationSource;
      bulkUploadId?: string | null;
      bulkUploadRow?: number | null;
      requestId?: string | null;
    },
  ): Promise<CreatedStudent> {
    const { fields, age } = student;
    const resolved = await this.categories.resolve(trx, context.organizationId, age, fields.grade);
    const { token, hash } = generateInvitationToken();
    const expiresAt = this.expiry();
    const consentStatus = initialConsentStatus(age);
    const studentId = await new SchoolStudentsRepository(trx).insertStudent({
      organizationId: context.organizationId,
      schoolId: context.schoolId,
      registeredBy: context.actorId,
      source: origin.source,
      bulkUploadId: origin.bulkUploadId ?? null,
      bulkUploadRow: origin.bulkUploadRow ?? null,
      requestId: origin.requestId ?? null,
      name: fields.name,
      dateOfBirth: fields.dateOfBirth,
      age,
      grade: fields.grade,
      gender: fields.gender,
      parentGuardianName: fields.parentGuardianName,
      address: fields.address,
      email: fields.email,
      mobile: fields.mobile,
      guardianEmail: fields.guardianEmail ?? null,
      guardianMobile: fields.guardianMobile ?? null,
      passwordHash: await this.placeholderPasswordHash(),
      category:
        resolved.status === 'ASSIGNED'
          ? { status: 'ASSIGNED', id: resolved.category.id }
          : { status: 'PENDING_REVIEW', reason: resolved.reason },
      consentStatus,
      invitationTokenHash: hash,
      invitationExpiresAt: expiresAt,
    });
    return {
      studentId,
      name: fields.name,
      email: fields.email,
      mobile: fields.mobile,
      category:
        resolved.status === 'ASSIGNED'
          ? { status: 'ASSIGNED', id: resolved.category.id, name: resolved.category.name }
          : { status: 'PENDING_REVIEW', reason: resolved.reason },
      consentStatus,
      token,
      expiresAt,
    };
  }

  async auditRegistered(
    context: SchoolContext,
    created: CreatedStudent,
    source: RegistrationSource,
    bulkUploadId: string | null = null,
  ): Promise<void> {
    await this.deps.audit.record({
      action: 'school-students.student.registered',
      outcome: 'success',
      actor: { type: 'user', id: context.actorId },
      resource: { type: 'student', id: created.studentId },
      tenant: { organizationId: context.organizationId, schoolId: context.schoolId },
      metadata: {
        source,
        categoryStatus: created.category.status,
        consentStatus: created.consentStatus,
        ...(bulkUploadId ? { bulkUploadId } : {}),
      },
    });
  }

  /**
   * Sends the activation link by email and SMS. A failed channel never undoes the registration:
   * it is recorded per channel and the School Admin can resend. The link and addresses are never
   * logged.
   */
  async deliverActivation(
    context: SchoolContext,
    student: { studentId: string; name: string; email: string; mobile: string },
    token: string,
    expiresAt: Date,
  ): Promise<ActivationDelivery> {
    const settings = this.deps.config.auth.invitations;
    const link = `${settings.acceptUrl}?token=${encodeURIComponent(token)}`;
    const key = hashInvitationToken(token);
    const hours = settings.ttlHours;
    const send = async (channel: 'email' | 'sms', run: () => Promise<unknown>) => {
      try {
        await run();
        return 'SENT' as const;
      } catch (error: unknown) {
        this.deps.logger.warn(
          { err: error, studentId: student.studentId, channel },
          'student activation message failed',
        );
        return 'FAILED' as const;
      }
    };
    const email = await send('email', () =>
      this.deps.integrations.email.send({
        to: [student.email],
        subject: `Activate your ${context.schoolName} exam account`,
        text: [
          `Hello ${student.name},`,
          `${context.schoolName} has registered you on the Online Examination System.`,
          `Open this link to choose your password and activate your account. It works once and expires in ${String(hours)} hours:`,
          link,
          'When you first sign in, you may be asked to verify your mobile number and to complete your parent or guardian’s consent.',
          'If you were not expecting this, contact your school.',
        ].join('\n\n'),
        template: 'school-student-activation',
        idempotencyKey: `student-activation:${key}:email`,
      }),
    );
    const sms = await send('sms', () =>
      this.deps.integrations.sms.send({
        to: student.mobile,
        body: `${context.schoolName} registered you for online exams. Set your password within ${String(hours)}h: ${link}`,
        idempotencyKey: `student-activation:${key}:sms`,
      }),
    );
    const at = this.now();
    await new SchoolStudentsRepository(this.deps.db).recordActivationDelivery(student.studentId, {
      email,
      sms,
      at,
    });
    await new AccountInvitationsRepository(this.deps.db).recordDelivery(
      student.studentId,
      email === 'SENT' || sms === 'SENT' ? 'SENT' : 'FAILED',
      at,
    );
    const delivered = email === 'SENT' || sms === 'SENT';
    await this.deps.audit.record({
      action: delivered ? 'school-students.activation.sent' : 'school-students.activation.failed',
      outcome: delivered ? 'success' : 'failure',
      actor: { type: 'user', id: context.actorId },
      resource: { type: 'student', id: student.studentId },
      tenant: { organizationId: context.organizationId, schoolId: context.schoolId },
      metadata: { email, sms, expiresAt: expiresAt.toISOString() },
    });
    return { email, sms };
  }

  /** A fresh activation token for an unactivated student (the old link stops working). */
  newActivationToken(): { token: string; hash: string; expiresAt: Date } {
    return { ...generateInvitationToken(), expiresAt: this.expiry() };
  }

  private async placeholderPasswordHash(): Promise<string> {
    placeholderHash ??= this.deps.passwordHasher.hash(generateOpaqueToken(32));
    return placeholderHash;
  }

  private expiry(): Date {
    return new Date(this.now().getTime() + this.deps.config.auth.invitations.ttlHours * 3_600_000);
  }

  now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
