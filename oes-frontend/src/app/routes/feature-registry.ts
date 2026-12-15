import { LayoutDashboard } from 'lucide-react';

import { accountModule } from '@/features/account/routes';
import { adminSupportModule } from '@/features/admin-support/routes';
import { adminUsersModule } from '@/features/admin-users/routes';
import { admitCardVerificationModule } from '@/features/admit-card-verification/routes';
import { authenticationModule } from '@/features/authentication/routes';
import { broadcastsModule } from '@/features/broadcasts/routes';
import { certificatesModule } from '@/features/certificates/routes';
import { competitionRegistrationModule } from '@/features/competition-registration/routes';
import { dashboardsModule } from '@/features/dashboards/routes';
import { emailNotificationsModule } from '@/features/email-notifications/routes';
import { emailTemplatesModule } from '@/features/email-templates/routes';
import { engagementCampaignsModule } from '@/features/engagement-campaigns/routes';
import { examEvaluationModule } from '@/features/exam-evaluation/routes';
import { examHistoryModule } from '@/features/exam-history/routes';
import { examSchedulingModule } from '@/features/exam-scheduling/routes';
import { examTemplatesModule } from '@/features/exam-templates/routes';
import { feeConfigurationModule } from '@/features/fee-configuration/routes';
import { financialReportsModule } from '@/features/financial-reports/routes';
import { guardianConsentModule } from '@/features/guardian-consent/routes';
import { improvementPlanModule } from '@/features/improvement-plan/routes';
import { leaderboardModule } from '@/features/leaderboard/routes';
import { level3Module } from '@/features/level-3/routes';
import { levelEligibilityModule } from '@/features/level-eligibility/routes';
import { level3ResultsModule } from '@/features/level3-results/routes';
import { messageNotificationsModule } from '@/features/message-notifications/routes';
import { myExamsModule } from '@/features/my-exams/routes';
import { notificationChannelsModule } from '@/features/notification-channels/routes';
import { notificationPreferencesModule } from '@/features/notification-preferences/routes';
import { notificationsModule } from '@/features/notifications/routes';
import { operationsModule } from '@/features/operations/routes';
import { organizationRevenueModule } from '@/features/organization-revenue/routes';
import { paymentManagementModule } from '@/features/payment-management/routes';
import { paymentReconciliationModule } from '@/features/payment-reconciliation/routes';
import { paymentsModule } from '@/features/payments/routes';
import { practiceTestModule } from '@/features/practice-test/routes';
import { proctoringReviewModule } from '@/features/proctoring-review/routes';
import { publicSiteModule } from '@/features/public-site/routes';
import { questionBankModule } from '@/features/question-bank/routes';
import { questionImportModule } from '@/features/question-import/routes';
import { reattemptModule } from '@/features/reattempt/routes';
import { reattemptRulesModule } from '@/features/reattempt-rules/routes';
import { registrationModule } from '@/features/registration/routes';
import { resultReviewModule } from '@/features/result-review/routes';
import { schoolAdminsModule } from '@/features/school-admins/routes';
import { schoolBulkUploadsModule } from '@/features/school-bulk-uploads/routes';
import { schoolPerformanceModule } from '@/features/school-performance/routes';
import { schoolResultsModule } from '@/features/school-results/routes';
import { schoolStudentsModule } from '@/features/school-students/routes';
import { schoolsModule } from '@/features/schools/routes';
import { smsTemplatesModule } from '@/features/sms-templates/routes';
import { studentCategoriesModule } from '@/features/student-categories/routes';
import { studentEngagementModule } from '@/features/student-engagement/routes';
import { studentExamEventsModule } from '@/features/student-exam-events/routes';
import { studentExamResultModule } from '@/features/student-exam-result/routes';
import { studentExamRunnerModule } from '@/features/student-exam-runner/routes';
import { studentExamStartModule } from '@/features/student-exam-start/routes';
import { studentLevel2Module } from '@/features/student-level-2/routes';
import { studentLevel3Module } from '@/features/student-level-3/routes';
import { studentProfileModule } from '@/features/student-profile/routes';
import { studentResultsModule } from '@/features/student-results/routes';
import { studentStudyMaterialsModule } from '@/features/student-study-materials/routes';
import { studentsModule } from '@/features/students/routes';
import { studyMaterialsModule } from '@/features/study-materials/routes';
import { systemSettingsModule } from '@/features/system-settings/routes';
import { whatsappTemplatesModule } from '@/features/whatsapp-templates/routes';

import { ROUTES } from './paths';
import { type FeatureModule, type HeaderAction, type NavigationItem } from './route-handle';

/**
 * Feature modules registered with the app. To add one:
 *   1. Create src/features/<name>/ with a `routes.tsx` exporting a FeatureModule.
 *   2. Import it here and append it to FEATURE_MODULES.
 * This is the only shared file a new feature needs to touch (plus the endpoint registry).
 */
export const FEATURE_MODULES: readonly FeatureModule[] = [
  publicSiteModule,
  registrationModule,
  authenticationModule,
  dashboardsModule,
  schoolsModule,
  schoolAdminsModule,
  organizationRevenueModule,
  financialReportsModule,
  adminUsersModule,
  schoolPerformanceModule,
  schoolResultsModule,
  schoolStudentsModule,
  schoolBulkUploadsModule,
  studentsModule,
  studentCategoriesModule,
  questionBankModule,
  questionImportModule,
  examTemplatesModule,
  systemSettingsModule,
  accountModule,
  studentProfileModule,
  studentResultsModule,
  examSchedulingModule,
  examEvaluationModule,
  proctoringReviewModule,
  levelEligibilityModule,
  level3Module,
  level3ResultsModule,
  studentExamEventsModule,
  studentExamStartModule,
  studentLevel2Module,
  studentLevel3Module,
  admitCardVerificationModule,
  studentExamRunnerModule,
  studentExamResultModule,
  certificatesModule,
  leaderboardModule,
  resultReviewModule,
  guardianConsentModule,
  notificationsModule,
  competitionRegistrationModule,
  practiceTestModule,
  paymentsModule,
  paymentReconciliationModule,
  feeConfigurationModule,
  paymentManagementModule,
  emailTemplatesModule,
  emailNotificationsModule,
  smsTemplatesModule,
  whatsappTemplatesModule,
  messageNotificationsModule,
  notificationChannelsModule,
  notificationPreferencesModule,
  broadcastsModule,
  studyMaterialsModule,
  studentStudyMaterialsModule,
  improvementPlanModule,
  reattemptModule,
  examHistoryModule,
  myExamsModule,
  reattemptRulesModule,
  engagementCampaignsModule,
  studentEngagementModule,
  operationsModule,
  adminSupportModule,
];

/** Shell-level navigation that exists independently of any feature. */
const CORE_NAVIGATION: readonly NavigationItem[] = [
  { id: 'dashboard', label: 'Dashboard', to: ROUTES.DASHBOARD, icon: LayoutDashboard, order: 0 },
];

export const NAVIGATION_ITEMS: readonly NavigationItem[] = [
  ...CORE_NAVIGATION,
  ...FEATURE_MODULES.flatMap((feature) => feature.navigation ?? []),
].sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));

/** Header controls contributed by features, in display order. */
export const HEADER_ACTIONS: readonly HeaderAction[] = FEATURE_MODULES.flatMap(
  (feature) => feature.headerActions ?? [],
).sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
