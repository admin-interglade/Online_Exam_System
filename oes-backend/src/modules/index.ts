import { adminDashboardModule } from './admin-dashboard/index.js';
import { adminSupportModule } from './admin-support/index.js';
import { adminUserManagementModule } from './admin-user-management/index.js';
import { authModule } from './auth/index.js';
import { broadcastsModule, examRemindersModule } from './broadcasts/index.js';
import {
  certificatesAdminModule,
  certificateTemplatesModule,
  publicCertificatesModule,
  studentCertificatesModule,
  studentScorecardModule,
} from './certificates/index.js';
import { connectivityModule } from './connectivity/index.js';
import { contactRequestsAdminModule, contactRequestsModule } from './contact-requests/index.js';
import {
  emailNotificationsModule,
  emailWebhookModule,
  studentEmailHistoryModule,
} from './email-notifications/index.js';
import { emailTemplatesModule } from './email-templates/index.js';
import {
  engagementCampaignsModule,
  engagementMetricsModule,
  engagementStudentModule,
} from './engagement/index.js';
import { examAttemptsModule, examAttemptsService } from './exam-attempts/index.js';
import { examEvaluationModule, studentExamResultModule } from './exam-evaluation/index.js';
import { examIdentityModule } from './exam-identity/index.js';
import { examMonitoringModule, examMonitoringReviewModule } from './exam-monitoring/index.js';
import { examPaperCacheModule } from './exam-paper-cache/index.js';
import { examProctorModule, examRunnerModule } from './exam-runner/index.js';
import { examEventsModule, studentExamEventsModule } from './exam-scheduling/index.js';
import { examTemplatesModule } from './exam-templates/index.js';
import { adminExamsModule } from './exams/index.js';
import { financialReportsModule } from './financial-reports/index.js';
import { improvementPlanModule } from './improvement-plan/index.js';
import { adminLeaderboardModule, studentLeaderboardModule } from './leaderboard/index.js';
import { levelEligibilityModule } from './level-eligibility/index.js';
import { level3AdminModule, level3PublicModule, level3StudentModule } from './level3/index.js';
import {
  certificateVerificationModule,
  level3ResultsAdminModule,
  level3ResultsPublicModule,
  level3ResultsStudentModule,
} from './level3-results/index.js';
import { logRetentionModule } from './log-retention/index.js';
import { clientLogsModule, logLevelModule } from './logging/index.js';
import {
  messageNotificationsModule,
  messagingWebhookModule,
  notificationChannelsModule,
  notificationPreferencesModule,
  studentNotificationHistoryModule,
  whatsappTemplatesModule,
} from './message-notifications/index.js';
import type { AppModule } from './module.types.js';
import { myExamsModule } from './my-exams/index.js';
import { operationsModule, operationsWebhookModule } from './operations/index.js';
import { organizationDashboardModule } from './organization-dashboard/index.js';
import { organizationRevenueModule } from './organization-revenue/index.js';
import {
  adminPaymentsModule,
  adminReportsModule,
  couponsAdminModule,
  examRegistrationsModule,
  feeConfigurationsAdminModule,
  paymentVerificationModule,
  paymentWebhookModule,
  studentPaymentsModule,
  studentRegistrationFeeModule,
} from './payments/index.js';
import {
  practiceAttemptsModule,
  practiceInfoModule,
  studentResultsModule,
} from './practice-tests/index.js';
import { publicSiteModule } from './public-site/index.js';
import { questionBankModule } from './question-bank/index.js';
import { questionImportModule } from './question-import/index.js';
import { queueOperationsModule } from './queue-operations/index.js';
import { reattemptAdminModule, reattemptStudentModule } from './reattempt/index.js';
import { resultReviewAttemptsModule, resultReviewModule } from './result-review/index.js';
import { schoolAdminDashboardModule } from './school-admin-dashboard/index.js';
import { schoolAdminManagementModule } from './school-admin-management/index.js';
import { bulkUploadsModule } from './school-bulk-uploads/index.js';
import { schoolManagementModule } from './school-management/index.js';
import {
  schoolPerformanceModule,
  sharedPerformanceReportsModule,
} from './school-performance/index.js';
import { schoolResultsModule } from './school-results/index.js';
import { guardianConsentModule, schoolStudentsModule } from './school-students/index.js';
import { smsTemplatesModule } from './sms-templates/index.js';
import { studentCategoriesAdminModule } from './student-categories/index.js';
import { studentDashboardModule } from './student-dashboard/index.js';
import { ownChangeRequestsModule, studentManagementModule } from './student-management/index.js';
import { studentNotificationsModule } from './student-notifications/index.js';
import { studentProfileModule } from './student-profile/index.js';
import { studyMaterialsAdminModule, studyMaterialsStudentModule } from './study-materials/index.js';
import {
  configurationModule,
  maintenanceModule,
  systemSettingsModule,
} from './system-settings/index.js';
import { clientTelemetryModule } from './telemetry/index.js';

/**
 * Registered feature modules (modules with HTTP routes). Scaffold a module with
 * `npm run module:new -- <name>`, then add it here. See src/modules/README.md.
 * Service-only modules (`organizations`, `schools`, `student-categories`) are used through their
 * `index.ts`.
 */
export const appModules: readonly AppModule[] = [
  authModule,
  publicSiteModule,
  contactRequestsModule,
  contactRequestsAdminModule,
  systemSettingsModule,
  studentDashboardModule,
  studentProfileModule,
  studentNotificationsModule,
  adminDashboardModule,
  schoolAdminDashboardModule,
  organizationRevenueModule,
  financialReportsModule,
  organizationDashboardModule,
  schoolResultsModule,
  schoolPerformanceModule,
  sharedPerformanceReportsModule,
  schoolManagementModule,
  schoolAdminManagementModule,
  adminUserManagementModule,
  studentManagementModule,
  ownChangeRequestsModule,
  schoolStudentsModule,
  guardianConsentModule,
  bulkUploadsModule,
  configurationModule,
  maintenanceModule,
  studentCategoriesAdminModule,
  level3AdminModule,
  level3StudentModule,
  level3PublicModule,
  level3ResultsAdminModule,
  level3ResultsStudentModule,
  level3ResultsPublicModule,
  certificateVerificationModule,
  adminExamsModule,
  questionImportModule,
  questionBankModule,
  practiceInfoModule,
  practiceAttemptsModule,
  studentResultsModule,
  examTemplatesModule,
  examEventsModule,
  studentExamEventsModule,
  examAttemptsModule,
  myExamsModule,
  examIdentityModule,
  examRunnerModule,
  examPaperCacheModule,
  queueOperationsModule,
  examProctorModule,
  examMonitoringModule,
  examMonitoringReviewModule,
  examEvaluationModule,
  resultReviewModule,
  resultReviewAttemptsModule,
  levelEligibilityModule,
  improvementPlanModule,
  reattemptAdminModule,
  // The exam-attempts eligibility check is wired in here: reattempt is imported by exam-attempts.
  reattemptStudentModule((deps) => {
    const attempts = examAttemptsService(deps);
    return async (principal, examId) => (await attempts.eligibility(principal, examId)).eligible;
  }),
  studentExamResultModule,
  studentScorecardModule,
  studentCertificatesModule,
  publicCertificatesModule,
  certificateTemplatesModule,
  certificatesAdminModule,
  studentLeaderboardModule,
  adminLeaderboardModule,
  connectivityModule,
  logLevelModule,
  operationsModule,
  operationsWebhookModule,
  adminSupportModule,
  logRetentionModule,
  clientLogsModule,
  clientTelemetryModule,
  emailTemplatesModule,
  emailNotificationsModule,
  studentEmailHistoryModule,
  emailWebhookModule,
  smsTemplatesModule,
  messageNotificationsModule,
  notificationChannelsModule,
  whatsappTemplatesModule,
  notificationPreferencesModule,
  studentNotificationHistoryModule,
  messagingWebhookModule,
  broadcastsModule,
  examRemindersModule,
  feeConfigurationsAdminModule,
  couponsAdminModule,
  adminPaymentsModule,
  adminReportsModule,
  studentRegistrationFeeModule,
  paymentVerificationModule,
  studentPaymentsModule,
  paymentWebhookModule,
  examRegistrationsModule,
  studyMaterialsAdminModule,
  studyMaterialsStudentModule,
  engagementCampaignsModule,
  engagementMetricsModule,
  engagementStudentModule,
];

export type { AppModule } from './module.types.js';
