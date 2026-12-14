import type { AppModule } from '../module.types.js';

import { adminPaymentsController, adminReportsController } from './admin-payments.controller.js';
import { couponsController } from './coupons.controller.js';
import { examRegistrationsController } from './exam-registrations.controller.js';
import { feeConfigurationController } from './fee-configuration.controller.js';
import { adminPaymentJobs } from './payment-jobs.js';
import {
  paymentVerifyController,
  paymentWebhookController,
  studentPaymentsController,
  studentRegistrationFeeController,
} from './student-payments.controller.js';

/**
 * Payments module public surface. Other agents/features append their modules and exports here.
 */

/** Registration fee configuration (docs/fee-configuration-api.md). */
export const feeConfigurationsAdminModule: AppModule = {
  name: 'fee-configurations-admin',
  prefix: '/admin/fee-configurations',
  routes: feeConfigurationController,
};

/** Discount coupons (docs/fee-configuration-api.md). */
export const couponsAdminModule: AppModule = {
  name: 'coupons-admin',
  prefix: '/admin/coupons',
  routes: couponsController,
};

/**
 * Organization Admin payment management, refunds and reconciliation
 * (docs/admin-payments-api.md), with the reconciliation, refund re-check and abandonment jobs.
 */
export const adminPaymentsModule: AppModule = {
  name: 'admin-payments',
  prefix: '/admin/payments',
  routes: adminPaymentsController,
  jobs: adminPaymentJobs,
};

/** Organization Admin revenue report (docs/admin-payments-api.md). */
export const adminReportsModule: AppModule = {
  name: 'admin-reports',
  prefix: '/admin/reports',
  routes: adminReportsController,
};

/** The student's registration fee: fee, coupon, order and status (docs/payments-api.md). */
export const studentRegistrationFeeModule: AppModule = {
  name: 'student-registration-fee',
  prefix: '/student/registration-fee',
  routes: studentRegistrationFeeController,
};

/** `POST /api/v1/payments/verify`: the student's checkout callback. */
export const paymentVerificationModule: AppModule = {
  name: 'payment-verification',
  prefix: '/payments',
  routes: paymentVerifyController,
};

/** The student's payment history and receipts. */
export const studentPaymentsModule: AppModule = {
  name: 'student-payments',
  prefix: '/student/payments',
  routes: studentPaymentsController,
};

/** `/api/v1/webhooks/payments/:gateway`: signed gateway events. */
export const paymentWebhookModule: AppModule = {
  name: 'payment-webhooks',
  prefix: '/webhooks/payments',
  routes: paymentWebhookController,
};

/** Competition enrolment: `/api/v1/student/exams/:examId/registrations`. */
export const examRegistrationsModule: AppModule = {
  name: 'exam-registrations',
  prefix: '/student/exams',
  routes: examRegistrationsController,
};

export {
  ExamFeePayments,
  type ExamFeePaymentsDeps,
  type ExamFeeRequest,
  notifyRegistrationConfirmed,
} from './exam-fee-payments.js';
export {
  PaymentLifecycle,
  type PaymentLifecycleDeps,
  type TransitionResult,
} from './payment-lifecycle.js';
export { type PaymentOrderDto } from './student-payments.schemas.js';
export { type ResolvedFee, resolveRegistrationFee } from './student-payments.service.js';
