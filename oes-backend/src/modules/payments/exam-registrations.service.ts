import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { ExamsService } from '../exams/index.js';

import { ExamRegistrationsRepository } from './exam-registrations.repository.js';
import type {
  CreateExamRegistrationBody,
  ExamRegistrationDto,
} from './exam-registrations.schemas.js';
import { StudentPaymentsRepository } from './student-payments.repository.js';

export interface ExamRegistrationsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly clock?: () => Date;
}

/**
 * Competition enrolment: a signed-in student registers for a published exam whose registration
 * window is open (decided by the exams module). The registration is CONFIRMED at once when the
 * student's registration fee is already paid, else PENDING_PAYMENT until the fee succeeds
 * (`PaymentLifecycle.succeed` confirms it).
 */
export class ExamRegistrationsService {
  constructor(private readonly deps: ExamRegistrationsDeps) {}

  async register(
    principal: Principal,
    examId: string,
    body: CreateExamRegistrationBody,
  ): Promise<ExamRegistrationDto> {
    const now = (this.deps.clock ?? (() => new Date()))();
    const payments = new StudentPaymentsRepository(this.deps.db);
    const student = await payments.findStudent(principal.userId);
    if (!student) throw AppError.forbidden(undefined, 'student-profile-missing');

    // Missing, unpublished, another organization's, or not open for registration: all 404.
    const exam = await new ExamsService(this.deps.db).findPublicExam(
      student.organization_id,
      examId,
      now,
    );
    if (exam?.status !== 'registration-open') throw AppError.notFound('exam');
    if (student.category_id !== exam.categoryId) {
      throw AppError.forbidden(
        'This competition is not open to your category.',
        'exam-category-mismatch',
      );
    }

    const created = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamRegistrationsRepository(trx);
      const studentPayments = new StudentPaymentsRepository(trx);
      // Same lock as create-order: the fee cannot become paid between the check and the insert.
      await studentPayments.lockStudent(student.user_id);
      if (await repository.findOwn(student.user_id, examId)) {
        throw new AppError('ALREADY_REGISTERED');
      }
      const paid = await studentPayments.paidRegistrationFee(student.user_id);
      const row = await repository.insert({
        organization_id: student.organization_id,
        school_id: student.school_id,
        exam_id: examId,
        student_id: student.user_id,
        status: paid ? 'CONFIRMED' : 'PENDING_PAYMENT',
        confirmed_at: paid ? now : null,
        cancelled_at: null,
        cancel_reason: null,
        parent_guardian_name: body.parentGuardianName,
        contact_email: body.email,
        contact_mobile: body.mobile,
        address_line: body.address.line,
        address_city: body.address.city,
        address_region: body.address.region,
        address_postal_code: body.address.postalCode,
      });
      if (!row) throw new AppError('ALREADY_REGISTERED');
      return row;
    });

    await this.deps.audit.record({
      action: 'payments.exam-registration.created',
      outcome: 'success',
      resource: { type: 'exam-registration', id: created.id },
      tenant: { organizationId: student.organization_id, schoolId: student.school_id },
      metadata: { examId, status: created.status },
    });
    return { registrationId: created.id, examId: created.exam_id, status: created.status };
  }
}
