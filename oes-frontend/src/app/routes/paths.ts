/**
 * Every app path in one place. Use these constants (never string literals) in links,
 * redirects and route definitions. Feature modules add their own paths in their
 * `routes.tsx` under a unique prefix, e.g. `/app/exams`.
 */
export const ROUTES = {
  HOME: '/',
  LOGIN: '/login',
  /** Password recovery (R3, R4): request a reset link or SMS code. */
  FORGOT_PASSWORD: '/forgot-password',
  /** Opened from the emailed link: `/reset-password?token=…`. */
  RESET_PASSWORD: '/reset-password',
  /** Mobile recovery: enter the SMS code and a new password. */
  RESET_PASSWORD_CODE: '/reset-password/code',
  /** Opened from an admin invitation email: `/accept-invitation?token=…` (oes-backend ADR 0008). */
  ACCEPT_INVITATION: '/accept-invitation',
  REGISTER: '/register',
  /** Contact verification (OES-34); also where login sends unverified students (OES-35). */
  REGISTER_VERIFY: '/register/verify',
  // Public information pages (OES-2). Content source pending approval (OES-30).
  ABOUT: '/about',
  EXAM_LEVELS: '/exam-levels',
  ELIGIBILITY: '/eligibility',
  EXAM_CALENDAR: '/exam-calendar',
  FAQ: '/faq',
  EXAM_RULES: '/exam-rules',
  CONTACT: '/contact',
  TERMS: '/terms',
  PRIVACY_POLICY: '/privacy-policy',
  REFUND_POLICY: '/refund-policy',
  APP: '/app',
  /** The student's personalised improvement plan after Level 1 (`?planId=` picks an earlier plan). */
  STUDENT_IMPROVEMENT_PLAN: '/app/student/improvement-plan',
  /** Student pages the improvement plan links to. Kept in step with their features' own paths. */
  STUDENT_LEVEL_2: '/app/student/level-2',
  /** "Ready for another attempt?": Level 1 re-attempt eligibility and re-registration. */
  STUDENT_REATTEMPT: '/app/student/reattempt',
  /** The student's Level 1 attempts, read-only. */
  STUDENT_EXAM_HISTORY: '/app/student/exam-history',
  /** Admin: Level 1 re-attempt rules and their version history. */
  REATTEMPT_RULES: '/app/exams/level-1/reattempt-rules',
  /** Admin: engagement campaigns (list, create, detail, edit) and the engagement dashboard. */
  ENGAGEMENT_CAMPAIGNS: '/app/engagement/campaigns',
  ENGAGEMENT_CAMPAIGN_NEW: '/app/engagement/campaigns/new',
  ENGAGEMENT_CAMPAIGN_DETAIL_PATTERN: '/app/engagement/campaigns/:campaignId',
  ENGAGEMENT_CAMPAIGN_EDIT_PATTERN: '/app/engagement/campaigns/:campaignId/edit',
  ENGAGEMENT_DASHBOARD: '/app/engagement/dashboard',
  /** Student: engagement messages and the communication preferences. */
  STUDENT_ENGAGEMENT_NOTIFICATIONS: '/app/student/engagement-messages',
  STUDENT_COMMUNICATION_PREFERENCES: '/app/student/communication-preferences',
  /** Admin screens where the wording of campaign emails and SMS is edited. */
  EMAIL_TEMPLATES: '/app/email-templates',
  SMS_TEMPLATES: '/app/sms-templates',
  STUDENT_STUDY_MATERIALS: '/app/student/study-materials',
  STUDENT_EXAM_EVENTS: '/app/student/exam-events',
  /** Question bank review list; filters such as `?importId=…&reviewStatus=PENDING_REVIEW`. */
  QUESTION_BANK: '/app/question-bank',
  /** Bulk question import (static segment, so it wins over `/app/question-bank/:questionId`). */
  QUESTION_IMPORT: '/app/question-bank/bulk-import',
  /** Practice test home; `/app/practice/:attemptId` opens an attempt by id. */
  PRACTICE: '/app/practice',
  DASHBOARD: '/app/dashboard',
  /** Account security for every signed-in role: change password, session details (R5). */
  ACCOUNT_SECURITY: '/app/account/security',
  /** 403, shown inside the signed-in shell (only signed-in users can lack a permission). */
  UNAUTHORIZED: '/app/unauthorized',
  /** Old public 403 path; redirects to UNAUTHORIZED so existing links keep working. */
  LEGACY_UNAUTHORIZED: '/unauthorized',
  NOT_FOUND: '*',
} as const;

/**
 * Where "Play the free quiz" links go. There is no quiz route yet, so they lead to registration;
 * point this at the quiz route once it exists and every CTA follows.
 */
export const FREE_QUIZ_ENTRY: string = ROUTES.REGISTER;

/** Location state passed when redirecting to the login page. */
export interface LoginRedirectState {
  /** Where to return after signing in. */
  from?: string;
  /**
   * Why the user is on the login page. `password-reset`: the password was just reset (a
   * confirmation, not an error). `idle`: signed out after inactivity. `signed-out`: the user
   * signed out (here or in another tab). `password-changed`: the policy ended the session after
   * a password change. `invitation-accepted`: an invited admin just set their password.
   */
  reason?:
    | 'expired'
    | 'unauthenticated'
    | 'password-reset'
    | 'idle'
    | 'signed-out'
    | 'password-changed'
    | 'invitation-accepted';
}
