/**
 * Endpoint registry. Each domain owns one `<domain>-endpoints.ts` file; register it here.
 * Components and hooks never contain URL strings — they call a service that reads these.
 *
 * Only add endpoints that the backend has confirmed. Unconfirmed ones go in the README's
 * "Pending API contracts" list instead of being guessed.
 */
export { ADMIN_DASHBOARD_ENDPOINTS } from './admin-dashboard-endpoints';
export { ADMIN_PAYMENT_ENDPOINTS } from './admin-payment-endpoints';
export { ADMIN_USER_ENDPOINTS } from './admin-user-endpoints';
export { AUTH_ENDPOINTS } from './auth-endpoints';
export { BROADCAST_ENDPOINTS } from './broadcast-endpoints';
export {
  ADMIN_CERTIFICATE_ENDPOINTS,
  PUBLIC_CERTIFICATE_ENDPOINTS,
  STUDENT_CERTIFICATE_ENDPOINTS,
} from './certificate-endpoints';
export { COMPETITION_REGISTRATION_ENDPOINTS } from './competition-registration-endpoints';
export { CONFIGURATION_ENDPOINTS } from './configuration-endpoints';
export {
  EXAM_CONFIGURATION_ENDPOINTS,
  STUDENT_CATEGORY_ENDPOINTS,
} from './exam-configuration-endpoints';
export {
  EXAM_EVALUATION_ENDPOINTS,
  STUDENT_EXAM_RESULT_ENDPOINTS,
} from './exam-evaluation-endpoints';
export { EXAM_TEMPLATE_ENDPOINTS } from './exam-template-endpoints';
export {
  LEVEL_ELIGIBILITY_ENDPOINTS,
  STUDENT_LEVEL_ENDPOINTS,
} from './level-eligibility-endpoints';
// export { CONFIGURATION_ENDPOINTS } from './configuration-endpoints';
export { ADMIN_SUPPORT_ENDPOINTS } from './admin-support-endpoints';
export { EMAIL_NOTIFICATION_ENDPOINTS, EMAIL_TEMPLATE_ENDPOINTS } from './email-endpoints';
export {
  ENGAGEMENT_CAMPAIGN_ENDPOINTS,
  STUDENT_ENGAGEMENT_ENDPOINTS,
} from './engagement-endpoints';
export {
  EXAM_SCHEDULING_ENDPOINTS,
  STUDENT_EXAM_EVENT_ENDPOINTS,
} from './exam-scheduling-endpoints';
export { FEE_CONFIGURATION_ENDPOINTS } from './fee-configuration-endpoints';
export { FINANCIAL_REPORT_ENDPOINTS } from './financial-report-endpoints';
export { IMPROVEMENT_PLAN_ENDPOINTS } from './improvement-plan-endpoints';
export {
  ADMIN_LEADERBOARD_ENDPOINTS,
  STUDENT_LEADERBOARD_ENDPOINTS,
} from './leaderboard-endpoints';
export {
  LEVEL_3_ADMIN_ENDPOINTS,
  LEVEL_3_PUBLIC_ENDPOINTS,
  LEVEL_3_STUDENT_ENDPOINTS,
} from './level-3-endpoints';
export {
  MESSAGE_NOTIFICATION_ENDPOINTS,
  NOTIFICATION_CHANNEL_ENDPOINTS,
  SMS_TEMPLATE_ENDPOINTS,
  STUDENT_NOTIFICATION_ENDPOINTS,
  WHATSAPP_TEMPLATE_ENDPOINTS,
} from './messaging-endpoints';
export { MY_EXAMS_ENDPOINTS } from './my-exams-endpoints';
export { OPERATIONS_ENDPOINTS } from './operations-endpoints';
export { ORGANIZATION_DASHBOARD_ENDPOINTS } from './organization-dashboard-endpoints';
export { ORGANIZATION_REVENUE_ENDPOINTS } from './organization-revenue-endpoints';
export { PAYMENT_ENDPOINTS } from './payment-endpoints';
export { PAYMENT_RECONCILIATION_ENDPOINTS } from './payment-reconciliation-endpoints';
export { PRACTICE_TEST_ENDPOINTS } from './practice-test-endpoints';
export { PROCTORING_REVIEW_ENDPOINTS } from './proctoring-review-endpoints';
export { PUBLIC_SITE_ENDPOINTS } from './public-site-endpoints';
export { QUESTION_BANK_ENDPOINTS } from './question-bank-endpoints';
export { QUESTION_IMPORT_ENDPOINTS } from './question-import-endpoints';
export { REATTEMPT_ENDPOINTS } from './reattempt-endpoints';
export { REGISTRATION_ENDPOINTS } from './registration-endpoints';
export { RESULT_REVIEW_ENDPOINTS } from './result-review-endpoints';
export { SCHOOL_ADMIN_DASHBOARD_ENDPOINTS } from './school-admin-dashboard-endpoints';
export { SCHOOL_ADMIN_ENDPOINTS } from './school-admin-endpoints';
export { BULK_UPLOAD_ENDPOINTS } from './school-bulk-upload-endpoints';
export { SCHOOL_ENDPOINTS } from './school-endpoints';
export { SCHOOL_PERFORMANCE_ENDPOINTS } from './school-performance-endpoints';
export { SCHOOL_RESULTS_ENDPOINTS } from './school-results-endpoints';
export { GUARDIAN_CONSENT_ENDPOINTS, SCHOOL_STUDENT_ENDPOINTS } from './school-students-endpoints';
export { STUDENT_ADMIN_ENDPOINTS } from './student-admin-endpoints';
export { STUDENT_ENDPOINTS } from './student-endpoints';
export { STUDENT_EXAM_RUNNER_ENDPOINTS } from './student-exam-runner-endpoints';
export {
  STUDENT_EXAM_START_ENDPOINTS,
  SYSTEM_HEALTH_ENDPOINTS,
} from './student-exam-start-endpoints';
export { STUDENT_RESULTS_ENDPOINTS } from './student-results-endpoints';
export {
  STUDENT_STUDY_MATERIAL_ENDPOINTS,
  STUDY_MATERIAL_ENDPOINTS,
} from './study-material-endpoints';
