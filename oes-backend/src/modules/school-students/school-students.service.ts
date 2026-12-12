import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { PasswordHasher } from '../../common/security/password.js';
import type { Principal } from '../../common/security/principal.js';
import type { AppConfig } from '../../config/index.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Integrations } from '../../integrations/index.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import {
  AGE_RANGE,
  checkDateOfBirth,
  DATE_OF_BIRTH_MESSAGES,
  GENDER_LABELS,
  GENDERS,
  GRADES,
  normalizeMobile,
  resolveAgeAsOf,
  todayInTimeZone,
} from '../auth/index.js';
import { StudentCategoriesService } from '../student-categories/index.js';
import { StudentManagementService } from '../student-management/index.js';

import {
  type ActivationDelivery,
  type CreatedStudent,
  DUPLICATE_MESSAGES,
  type SchoolContext,
  SchoolStudentRegistrar,
} from './school-student-registrar.js';
import {
  type SchoolScope,
  type SchoolStudentRow,
  SchoolStudentsRepository,
} from './school-students.repository.js';
import {
  ACTIVATION_RESEND_COOLDOWN_SECONDS,
  activationStatus,
  CONSENT_AGE_THRESHOLD,
  initialConsentStatus,
  SCHOOL_STUDENT_STATUSES,
  schoolStudentStatus,
} from './school-students.rules.js';
import type {
  ListSchoolStudentsQuery,
  RegisterSchoolStudentBody,
  SchoolStudentAction,
  SchoolStudentDetailDto,
  SchoolStudentSummaryDto,
  UpdateSchoolStudentBody,
} from './school-students.schemas.js';

export interface SchoolStudentsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly integrations: Pick<Integrations, 'email' | 'sms'>;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth' | 'audit'>;
  readonly logger: Logger;
  readonly now?: () => Date;
}

/**
 * The School Admin's school, from the session only (`users.school_id`, re-read on every
 * request). Organization-level admins have no school scope and get 403, so this screen can never
 * be pointed at another school.
 */
export function requireSchoolScope(principal: Principal): SchoolScope {
  const tenant = principal.tenant;
  if (!tenant?.schoolId) throw AppError.forbidden(undefined, 'no-school-scope');
  return { organizationId: tenant.organizationId, schoolId: tenant.schoolId };
}

const UNIQUE_FIELDS: Readonly<Record<string, 'email' | 'mobile'>> = {
  uq_users_email: 'email',
  uq_users_mobile: 'mobile',
};

function duplicateError(fields: readonly ('email' | 'mobile')[]): AppError {
  return new AppError('CONFLICT', {
    message: 'An account with these details already exists.',
    details: fields.map((field) => ({ field: `body.${field}`, issue: DUPLICATE_MESSAGES[field] })),
  });
}

function categoryDto(
  row: Pick<
    SchoolStudentRow,
    'category_id' | 'category_name' | 'category_status' | 'category_review_reason'
  >,
) {
  return {
    status: row.category_status,
    id: row.category_id,
    name: row.category_name,
    reviewReason: row.category_status === 'PENDING_REVIEW' ? row.category_review_reason : null,
  };
}

/** A sentence for the confirmation screen, matching what was actually sent. */
export function registrationMessage(delivery: ActivationDelivery): string {
  const channels = [
    delivery.email === 'SENT' ? 'email' : null,
    delivery.sms === 'SENT' ? 'SMS' : null,
  ].filter((value) => value !== null);
  if (channels.length === 0) {
    return 'Student registered, but the activation instructions could not be sent. Use “Resend activation” to try again.';
  }
  return `Student registered successfully. Activation instructions were sent by ${channels.join(' and ')}.`;
}

/**
 * Students of one school, registered and managed by its School Admins (ADR 0013). Every call is
 * bounded by the session's school: students of other schools are 404, whatever the id.
 */
export class SchoolStudentsService {
  readonly registrar: SchoolStudentRegistrar;
  private readonly management: StudentManagementService;

  constructor(private readonly deps: SchoolStudentsDeps) {
    this.registrar = new SchoolStudentRegistrar(deps);
    this.management = new StudentManagementService({
      db: deps.db,
      audit: deps.audit,
      config: deps.config,
    });
  }

  /** The School Admin's school with its name, for messages. 403 if it is gone or inactive. */
  async context(
    principal: Principal,
  ): Promise<SchoolContext & { code: string | null; city: string | null }> {
    const scope = requireSchoolScope(principal);
    const school = await new SchoolStudentsRepository(this.deps.db).school(scope);
    if (!school?.is_active) {
      throw AppError.forbidden(undefined, 'school-not-active');
    }
    return {
      ...scope,
      schoolName: school.name,
      code: school.code,
      city: school.city,
      actorId: principal.userId,
    };
  }

  async options(principal: Principal) {
    const context = await this.context(principal);
    const categories = await new SchoolStudentsRepository(this.deps.db).categories(
      context.organizationId,
    );
    return {
      school: {
        id: context.schoolId,
        name: context.schoolName,
        code: context.code,
        city: context.city,
      },
      grades: GRADES.map((grade) => ({ value: grade, label: `Grade ${String(grade)}` })),
      genders: GENDERS.map((gender) => ({ value: gender, label: GENDER_LABELS[gender] })),
      ageRange: { min: AGE_RANGE.min, max: AGE_RANGE.max },
      ageAsOf: await this.ageAsOf(context.organizationId),
      categories,
      statuses: [...SCHOOL_STUDENT_STATUSES],
      consent: { requiredBelowAge: CONSENT_AGE_THRESHOLD, capturedAt: 'FIRST_LOGIN' as const },
      activation: {
        channels: ['EMAIL' as const, 'SMS' as const],
        linkValidHours: this.deps.config.auth.invitations.ttlHours,
      },
    };
  }

  /** The category registration would assign (display only; registration decides again). */
  async categoryPreview(principal: Principal, query: { dateOfBirth: string; grade: number }) {
    const context = await this.context(principal);
    const dob = checkDateOfBirth(
      query.dateOfBirth,
      this.today(),
      await this.ageAsOf(context.organizationId),
    );
    if (!dob.ok) {
      return {
        age: null,
        ageIssue: DATE_OF_BIRTH_MESSAGES[dob.issue],
        category: null,
        consentRequired: null,
      };
    }
    const resolved = await new StudentCategoriesService().resolve(
      this.deps.db,
      context.organizationId,
      dob.age,
      query.grade,
    );
    return {
      age: dob.age,
      ageIssue: null,
      category:
        resolved.status === 'ASSIGNED'
          ? {
              status: 'ASSIGNED' as const,
              id: resolved.category.id,
              name: resolved.category.name,
              reviewReason: null,
            }
          : {
              status: 'PENDING_REVIEW' as const,
              id: null,
              name: null,
              reviewReason: resolved.reason,
            },
      consentRequired: initialConsentStatus(dob.age) === 'PENDING',
    };
  }

  async register(principal: Principal, body: RegisterSchoolStudentBody) {
    const context = await this.context(principal);
    const repository = new SchoolStudentsRepository(this.deps.db);
    if (body.requestId) {
      const existing = await repository.findByRequestId(context, body.requestId);
      if (existing) return this.replayed(context, existing);
    }

    const dob = checkDateOfBirth(
      body.dateOfBirth,
      this.today(),
      await this.ageAsOf(context.organizationId),
    );
    if (!dob.ok) {
      throw AppError.validation([
        { field: 'body.dateOfBirth', issue: DATE_OF_BIRTH_MESSAGES[dob.issue] },
      ]);
    }
    const fields = {
      ...body,
      mobile: normalizeMobile(body.mobile),
      guardianEmail: body.guardianEmail ?? null,
      guardianMobile: body.guardianMobile == null ? null : normalizeMobile(body.guardianMobile),
    };
    const taken = await repository.findTaken([fields.email], [fields.mobile]);
    const duplicates = (['email', 'mobile'] as const).filter((field) =>
      field === 'email' ? taken.emails.size > 0 : taken.mobiles.size > 0,
    );
    if (duplicates.length > 0) throw duplicateError(duplicates);

    let created: CreatedStudent;
    try {
      created = await withTransaction(this.deps.db, (trx) =>
        this.registrar.create(
          trx,
          context,
          { fields, age: dob.age },
          { source: 'MANUAL', requestId: body.requestId ?? null },
        ),
      );
    } catch (error: unknown) {
      const constraint = uniqueViolationConstraint(error);
      if (constraint === 'uq_school_student_registrations_request' && body.requestId) {
        const existing = await repository.findByRequestId(context, body.requestId);
        if (existing) return this.replayed(context, existing);
      }
      const field = constraint === null ? undefined : UNIQUE_FIELDS[constraint];
      if (field) throw duplicateError([field]);
      throw error;
    }

    await this.registrar.auditRegistered(context, created, 'MANUAL');
    const delivery = await this.registrar.deliverActivation(
      context,
      created,
      created.token,
      created.expiresAt,
    );
    return {
      student: await this.get(principal, created.studentId),
      replayed: false,
      message: registrationMessage(delivery),
    };
  }

  private async replayed(context: SchoolContext, studentId: string) {
    const row = await new SchoolStudentsRepository(this.deps.db).find(context, studentId);
    if (!row) throw AppError.notFound('student');
    return {
      student: this.toDetail(row),
      replayed: true,
      message: 'This student was already registered by this request.',
    };
  }

  async list(principal: Principal, query: ListSchoolStudentsQuery) {
    const scope = requireSchoolScope(principal);
    const repository = new SchoolStudentsRepository(this.deps.db);
    const filters = {
      q: query.q || undefined,
      grade: query.grade,
      category: query.category,
      status: query.status,
      activation: query.activation,
      consent: query.consent,
    };
    const [rows, total] = await Promise.all([
      repository.search(scope, filters, query.sort, toLimitOffset(query)),
      repository.count(scope, filters),
    ]);
    return { items: rows.map((row) => this.toSummary(row)), page: buildPageMeta(query, total) };
  }

  async get(principal: Principal, id: string): Promise<SchoolStudentDetailDto> {
    const row = await new SchoolStudentsRepository(this.deps.db).find(
      requireSchoolScope(principal),
      id,
    );
    if (!row) throw AppError.notFound('student');
    return this.toDetail(row);
  }

  /**
   * Corrects permitted details. Date of birth and grade go through the same correction path as
   * Portal Admin edits (category re-resolved, old and new values recorded). Email and mobile can
   * be corrected only until activation; a new activation link then goes to the new details.
   */
  async update(principal: Principal, id: string, body: UpdateSchoolStudentBody) {
    const context = await this.context(principal);
    const email = body.email;
    const mobile = body.mobile === undefined ? undefined : normalizeMobile(body.mobile);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new SchoolStudentsRepository(trx);
      if (!(await repository.lock(context, id))) throw AppError.notFound('student');
      const current = await repository.find(context, id);
      if (!current) throw AppError.notFound('student');
      if (current.merged_into_user_id) throw new AppError('STUDENT_MERGED');

      const changed: string[] = [];
      const emailChanged = email !== undefined && email !== current.email;
      const mobileChanged = mobile !== undefined && mobile !== current.mobile;
      if (emailChanged || mobileChanged) {
        const activation = activationStatus(this.invitationOf(current), this.now());
        if (activation === 'COMPLETED') throw new AppError('STUDENT_CONTACT_LOCKED');
        const taken = await repository.findTaken(
          emailChanged ? [email] : [],
          mobileChanged ? [mobile] : [],
        );
        const duplicates: ('email' | 'mobile')[] = [];
        if (emailChanged && taken.emails.size > 0) duplicates.push('email');
        if (mobileChanged && taken.mobiles.size > 0) duplicates.push('mobile');
        if (duplicates.length > 0) throw duplicateError(duplicates);
        await repository.updateContact(id, {
          email: emailChanged ? email : undefined,
          mobile: mobileChanged ? mobile : undefined,
        });
        if (emailChanged) changed.push('email');
        if (mobileChanged) changed.push('mobile');
      }

      const profile = {
        name: body.name !== undefined && body.name !== current.full_name ? body.name : undefined,
        gender:
          body.gender !== undefined && body.gender !== current.gender ? body.gender : undefined,
        parentGuardianName:
          body.parentGuardianName !== undefined &&
          body.parentGuardianName !== current.parent_guardian_name
            ? body.parentGuardianName
            : undefined,
        address:
          body.address !== undefined && body.address !== current.address ? body.address : undefined,
      };
      await repository.updateProfile(id, profile);
      const profileFields = {
        name: 'name',
        gender: 'gender',
        parentGuardianName: 'parentGuardianName',
        address: 'address',
      } as const;
      for (const key of Object.keys(profileFields) as (keyof typeof profileFields)[]) {
        if (profile[key] !== undefined) changed.push(profileFields[key]);
      }

      const guardianMobile =
        body.guardianMobile === undefined || body.guardianMobile === null
          ? body.guardianMobile
          : normalizeMobile(body.guardianMobile);
      const guardian = {
        guardianEmail:
          body.guardianEmail !== undefined && body.guardianEmail !== current.guardian_email
            ? body.guardianEmail
            : undefined,
        guardianMobile:
          guardianMobile !== undefined && guardianMobile !== current.guardian_mobile
            ? guardianMobile
            : undefined,
      };
      await repository.updateGuardianContacts(context, id, guardian);
      if (guardian.guardianEmail !== undefined) changed.push('guardianEmail');
      if (guardian.guardianMobile !== undefined) changed.push('guardianMobile');

      const dobChanged =
        body.dateOfBirth !== undefined && body.dateOfBirth !== current.date_of_birth;
      const gradeChanged = body.grade !== undefined && body.grade !== current.grade;
      let categoryRecalculated = false;
      let categoryChanged = false;
      if (dobChanged || gradeChanged) {
        const applied = await this.management.applyChanges(trx, {
          organizationId: context.organizationId,
          studentId: id,
          actorId: principal.userId,
          changes: {
            ...(dobChanged ? { dateOfBirth: body.dateOfBirth } : {}),
            ...(gradeChanged ? { grade: body.grade } : {}),
          },
          reason: body.reason,
          source: 'ADMIN_EDIT',
          changeRequestId: null,
        });
        categoryRecalculated = applied.categoryRecalculated;
        categoryChanged =
          applied.categoryBefore.id !== applied.categoryAfter.id ||
          applied.categoryBefore.status !== applied.categoryAfter.status;
        changed.push(...applied.updatedFields);
      }

      if (changed.length === 0) {
        throw AppError.validation([{ issue: 'These values are already on the profile.' }]);
      }

      let activationToken: { token: string; expiresAt: Date } | null = null;
      if (emailChanged || mobileChanged) {
        const fresh = this.registrar.newActivationToken();
        await repository.rotateInvitation(id, {
          tokenHash: fresh.hash,
          expiresAt: fresh.expiresAt,
        });
        activationToken = { token: fresh.token, expiresAt: fresh.expiresAt };
      }
      return { changed, categoryRecalculated, categoryChanged, activationToken };
    });

    await this.deps.audit.record({
      action: 'school-students.student.updated',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'student', id },
      tenant: { organizationId: context.organizationId, schoolId: context.schoolId },
      metadata: {
        changed: outcome.changed,
        reason: body.reason,
        categoryRecalculated: outcome.categoryRecalculated,
        categoryChanged: outcome.categoryChanged,
      },
    });
    if (outcome.categoryChanged) {
      await this.deps.audit.record({
        action: 'school-students.category.changed',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'student', id },
        tenant: { organizationId: context.organizationId, schoolId: context.schoolId },
        metadata: { reason: body.reason },
      });
    }
    let activationResent = false;
    if (outcome.activationToken) {
      const student = await this.get(principal, id);
      await this.registrar.deliverActivation(
        context,
        { studentId: id, name: student.name, email: student.email, mobile: student.mobile },
        outcome.activationToken.token,
        outcome.activationToken.expiresAt,
      );
      activationResent = true;
    }
    return {
      student: await this.get(principal, id),
      updatedFields: outcome.changed,
      categoryRecalculated: outcome.categoryRecalculated,
      categoryChanged: outcome.categoryChanged,
      activationResent,
    };
  }

  /** Deactivates the account (sessions end); payments, attempts, results and history are kept. */
  async deactivate(principal: Principal, id: string, reason: string) {
    const context = await this.context(principal);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      if (!(await new SchoolStudentsRepository(trx).lock(context, id))) {
        throw AppError.notFound('student');
      }
      return this.management.deactivateIn(trx, {
        organizationId: context.organizationId,
        actorId: principal.userId,
        id,
        reason,
      });
    });
    if (outcome.changed) {
      await this.deps.audit.record({
        action: 'school-students.student.deactivated',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'student', id },
        tenant: { organizationId: context.organizationId, schoolId: context.schoolId },
        metadata: { reason, sessionsRevoked: outcome.revoked },
      });
    }
    return { student: await this.get(principal, id), changed: outcome.changed };
  }

  async reactivate(principal: Principal, id: string, reason: string) {
    const context = await this.context(principal);
    const changed = await withTransaction(this.deps.db, async (trx) => {
      if (!(await new SchoolStudentsRepository(trx).lock(context, id))) {
        throw AppError.notFound('student');
      }
      return this.management.reactivateIn(trx, { organizationId: context.organizationId, id });
    });
    if (changed) {
      await this.deps.audit.record({
        action: 'school-students.student.reactivated',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'student', id },
        tenant: { organizationId: context.organizationId, schoolId: context.schoolId },
        metadata: { reason },
      });
    }
    return { student: await this.get(principal, id), changed };
  }

  /** Sends a new activation link (the previous one stops working). */
  async resendActivation(principal: Principal, id: string) {
    const context = await this.context(principal);
    const now = this.now();
    const fresh = this.registrar.newActivationToken();
    const student = await withTransaction(this.deps.db, async (trx) => {
      const repository = new SchoolStudentsRepository(trx);
      if (!(await repository.lock(context, id))) throw AppError.notFound('student');
      const current = await repository.find(context, id);
      if (!current) throw AppError.notFound('student');
      const invitation = await repository.lockInvitation(context, id);
      if (!invitation || invitation.status === 'ACCEPTED') {
        throw new AppError('ACTIVATION_ALREADY_COMPLETED');
      }
      if (schoolStudentStatus(current.user_status, current.merged_into_user_id) === 'DEACTIVATED') {
        throw AppError.conflict('This account is deactivated. Reactivate it first.');
      }
      if (current.merged_into_user_id) throw new AppError('STUDENT_MERGED');
      const availableAt = this.resendAvailableAt(current);
      if (availableAt && availableAt > now) {
        const seconds = Math.ceil((availableAt.getTime() - now.getTime()) / 1000);
        throw new AppError('ACTIVATION_RESEND_COOLDOWN', {
          headers: { 'Retry-After': String(seconds) },
        });
      }
      await repository.rotateInvitation(id, { tokenHash: fresh.hash, expiresAt: fresh.expiresAt });
      return current;
    });
    await this.registrar.deliverActivation(
      context,
      { studentId: id, name: student.full_name, email: student.email, mobile: student.mobile },
      fresh.token,
      fresh.expiresAt,
    );
    return this.get(principal, id);
  }

  // --- mapping --------------------------------------------------------------------------------

  private invitationOf(row: SchoolStudentRow) {
    return row.invitation_status && row.invitation_expires_at
      ? { status: row.invitation_status, expiresAt: row.invitation_expires_at }
      : null;
  }

  private resendAvailableAt(row: SchoolStudentRow): Date | null {
    if (row.activation_last_sent_at === null) return null;
    return new Date(
      row.activation_last_sent_at.getTime() + ACTIVATION_RESEND_COOLDOWN_SECONDS * 1000,
    );
  }

  toSummary(row: SchoolStudentRow): SchoolStudentSummaryDto {
    return {
      id: row.user_id,
      name: row.full_name,
      email: row.email,
      mobile: row.mobile,
      grade: row.grade,
      category: categoryDto(row),
      status: schoolStudentStatus(row.user_status, row.merged_into_user_id),
      activation: activationStatus(this.invitationOf(row), this.now()),
      consent: row.consent_status,
      registeredBySchool: row.registered_by_school,
      registeredAt: row.created_at.toISOString(),
    };
  }

  toDetail(row: SchoolStudentRow): SchoolStudentDetailDto {
    const summary = this.toSummary(row);
    const now = this.now();
    const availableAt = this.resendAvailableAt(row);
    const cooling = availableAt !== null && availableAt > now;
    const activationOpen = summary.activation !== 'COMPLETED';
    const usable = summary.status !== 'DEACTIVATED' && summary.status !== 'MERGED';
    const actions: SchoolStudentAction[] = [];
    if (summary.status !== 'MERGED') {
      actions.push('EDIT', summary.status === 'DEACTIVATED' ? 'REACTIVATE' : 'DEACTIVATE');
      if (activationOpen && usable) actions.push('RESEND_ACTIVATION');
    }
    const deactivated = summary.status === 'DEACTIVATED' || summary.status === 'MERGED';
    const relationship = row.consent_guardian_relationship as
      'MOTHER' | 'FATHER' | 'LEGAL_GUARDIAN' | 'OTHER' | null;
    return {
      ...summary,
      dateOfBirth: row.date_of_birth,
      ageAtRegistration: row.age_at_registration,
      gender: row.gender,
      parentGuardianName: row.parent_guardian_name,
      guardianEmail: row.guardian_email,
      guardianMobile: row.guardian_mobile,
      address: row.address,
      emailVerified: row.email_verified,
      mobileVerified: row.mobile_verified,
      school: { id: row.school_id, name: row.school_name, code: row.school_code },
      activationDetails: {
        status: summary.activation,
        expiresAt: activationOpen ? (row.invitation_expires_at?.toISOString() ?? null) : null,
        lastSentAt: row.activation_last_sent_at?.toISOString() ?? null,
        sendCount: row.activation_send_count ?? 0,
        email: row.activation_email_status,
        sms: row.activation_sms_status,
        canResend: activationOpen && usable && row.registered_by_school && !cooling,
        resendAvailableAt: activationOpen && cooling ? availableAt.toISOString() : null,
      },
      consentDetails: {
        status: row.consent_status,
        givenAt: row.consent_given_at?.toISOString() ?? null,
        guardianName: row.consent_guardian_name,
        guardianRelationship: relationship,
      },
      deactivation: deactivated
        ? {
            at: (row.deactivated_at ?? row.updated_at).toISOString(),
            reason: row.deactivation_reason,
            by: row.deactivated_by_name,
          }
        : null,
      contactEditable: activationOpen && summary.status !== 'MERGED',
      updatedAt: row.updated_at.toISOString(),
      allowedActions: actions,
    };
  }

  private today(): string {
    return todayInTimeZone(this.now());
  }

  /** The date ages are counted on: the age cut-off date, or today when none is set. */
  private ageAsOf(organizationId: string): Promise<string> {
    return resolveAgeAsOf(this.deps.db, organizationId, this.today());
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
