/**
 * Stable, machine-readable error codes. Clients branch on `code`, never on `message`.
 * Add codes here rather than inventing ad-hoc strings in modules.
 */
export const ERROR_CODES = {
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  HTTPS_REQUIRED: 'HTTPS_REQUIRED',
  ORIGIN_NOT_ALLOWED: 'ORIGIN_NOT_ALLOWED',
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  // Contact verification (OES-34)
  OTP_INVALID: 'OTP_INVALID',
  OTP_EXPIRED: 'OTP_EXPIRED',
  OTP_ALREADY_USED: 'OTP_ALREADY_USED',
  OTP_ATTEMPTS_EXCEEDED: 'OTP_ATTEMPTS_EXCEEDED',
  OTP_RESEND_COOLDOWN: 'OTP_RESEND_COOLDOWN',
  OTP_RESEND_LIMIT: 'OTP_RESEND_LIMIT',
  OTP_DELIVERY_FAILED: 'OTP_DELIVERY_FAILED',
  CONTACT_VERIFICATION_REQUIRED: 'CONTACT_VERIFICATION_REQUIRED',
  // Login (OES-35)
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
  // Public contact form (OES-32)
  CAPTCHA_FAILED: 'CAPTCHA_FAILED',
  // Password recovery and change (R3–R5)
  PASSWORD_RESET_INVALID: 'PASSWORD_RESET_INVALID',
  CURRENT_PASSWORD_INCORRECT: 'CURRENT_PASSWORD_INCORRECT',
  // School onboarding (ADR 0008)
  SCHOOL_CODE_TAKEN: 'SCHOOL_CODE_TAKEN',
  SCHOOL_NAME_TAKEN: 'SCHOOL_NAME_TAKEN',
  SCHOOL_INACTIVE: 'SCHOOL_INACTIVE',
  ACCOUNT_ALREADY_EXISTS: 'ACCOUNT_ALREADY_EXISTS',
  INVITATION_INVALID: 'INVITATION_INVALID',
  INVITATION_RESEND_COOLDOWN: 'INVITATION_RESEND_COOLDOWN',
  // Student management (ADR 0010)
  STUDENT_MERGE_CONFLICT: 'STUDENT_MERGE_CONFLICT',
  STUDENT_MERGED: 'STUDENT_MERGED',
  CHANGE_REQUEST_DECIDED: 'CHANGE_REQUEST_DECIDED',
  CHANGE_REQUEST_PENDING: 'CHANGE_REQUEST_PENDING',
  // School student registration and bulk uploads (ADR 0013)
  STUDENT_CONTACT_LOCKED: 'STUDENT_CONTACT_LOCKED',
  LAST_ORGANIZATION_ADMIN: 'LAST_ORGANIZATION_ADMIN',
  ACTIVATION_ALREADY_COMPLETED: 'ACTIVATION_ALREADY_COMPLETED',
  ACTIVATION_RESEND_COOLDOWN: 'ACTIVATION_RESEND_COOLDOWN',
  BULK_UPLOAD_INVALID_FILE: 'BULK_UPLOAD_INVALID_FILE',
  BULK_UPLOAD_STATE: 'BULK_UPLOAD_STATE',
  // Financial report exports (ADR 0018)
  EXPORT_NOT_READY: 'EXPORT_NOT_READY',
  EXPORT_EXPIRED: 'EXPORT_EXPIRED',
  // Practice tests (docs/practice-tests-api.md)
  DAILY_PRACTICE_LIMIT_REACHED: 'DAILY_PRACTICE_LIMIT_REACHED',
  INSUFFICIENT_QUESTIONS: 'INSUFFICIENT_QUESTIONS',
  // Email templates (docs/email-notifications-api.md)
  EMAIL_TEMPLATE_EXISTS: 'EMAIL_TEMPLATE_EXISTS',
  EMAIL_TEMPLATE_INVALID: 'EMAIL_TEMPLATE_INVALID',
  // SMS templates and messaging (docs/messaging-api.md)
  SMS_TEMPLATE_EXISTS: 'SMS_TEMPLATE_EXISTS',
  SMS_TEMPLATE_INVALID: 'SMS_TEMPLATE_INVALID',
  CHANNEL_UNAVAILABLE: 'CHANNEL_UNAVAILABLE',
  // Exam templates (ADR 0020)
  EXAM_TEMPLATE_LOCKED: 'EXAM_TEMPLATE_LOCKED',
  EXAM_TEMPLATE_NOT_PUBLISHABLE: 'EXAM_TEMPLATE_NOT_PUBLISHABLE',
  // Fee configuration and coupons (docs/fee-configuration-api.md)
  FEE_PERIOD_OVERLAP: 'FEE_PERIOD_OVERLAP',
  COUPON_CODE_EXISTS: 'COUPON_CODE_EXISTS',
  COUPON_USAGE_LIMIT_BELOW_USED: 'COUPON_USAGE_LIMIT_BELOW_USED',
  // Student payments and competition enrolment (docs/payments-api.md)
  FEE_NOT_CONFIGURED: 'FEE_NOT_CONFIGURED',
  COUPON_NOT_FOUND: 'COUPON_NOT_FOUND',
  COUPON_EXPIRED: 'COUPON_EXPIRED',
  COUPON_NOT_ELIGIBLE: 'COUPON_NOT_ELIGIBLE',
  COUPON_USAGE_LIMIT_REACHED: 'COUPON_USAGE_LIMIT_REACHED',
  PAYMENT_ALREADY_COMPLETED: 'PAYMENT_ALREADY_COMPLETED',
  PAYMENT_SIGNATURE_INVALID: 'PAYMENT_SIGNATURE_INVALID',
  RECEIPT_NOT_READY: 'RECEIPT_NOT_READY',
  ALREADY_REGISTERED: 'ALREADY_REGISTERED',
  // Admin payment management and reconciliation (docs/admin-payments-api.md)
  REFUND_EXCEEDS_BALANCE: 'REFUND_EXCEEDS_BALANCE',
  PAYMENT_NOT_REFUNDABLE: 'PAYMENT_NOT_REFUNDABLE',
  RECONCILIATION_IN_PROGRESS: 'RECONCILIATION_IN_PROGRESS',
  // Exam scheduling (ADR 0021)
  SLOT_FULL: 'SLOT_FULL',
  ALREADY_ASSIGNED: 'ALREADY_ASSIGNED',
  SLOT_UNAVAILABLE: 'SLOT_UNAVAILABLE',
  REGISTRATION_CLOSED: 'REGISTRATION_CLOSED',
  EVENT_CANCELLED: 'EVENT_CANCELLED',
  EVENT_NOT_OPEN: 'EVENT_NOT_OPEN',
  EVENT_LOCKED: 'EVENT_LOCKED',
  ALLOCATION_MODE_MISMATCH: 'ALLOCATION_MODE_MISMATCH',
  ASSIGNMENT_REJECTED: 'ASSIGNMENT_REJECTED',
  NOT_ELIGIBLE: 'NOT_ELIGIBLE',
  // Exam start eligibility (docs/exam-eligibility-api.md)
  EXAM_NOT_ELIGIBLE: 'EXAM_NOT_ELIGIBLE',
  EVENT_NOT_SCHEDULABLE: 'EVENT_NOT_SCHEDULABLE',
  SLOT_HAS_ASSIGNMENTS: 'SLOT_HAS_ASSIGNMENTS',
  SLOT_CAPACITY_BELOW_ASSIGNED: 'SLOT_CAPACITY_BELOW_ASSIGNED',
  RESCHEDULE_CONFLICTS_WITH_SLOTS: 'RESCHEDULE_CONFLICTS_WITH_SLOTS',
  // Exam runner (docs/exam-runner-api.md)
  ATTEMPT_NOT_FOUND: 'ATTEMPT_NOT_FOUND',
  STUDENT_NOT_FOUND: 'STUDENT_NOT_FOUND',
  SUPPORT_ACCESS_DISABLED: 'SUPPORT_ACCESS_DISABLED',
  QUESTION_NOT_FOUND: 'QUESTION_NOT_FOUND',
  ATTEMPT_NOT_ACTIVE: 'ATTEMPT_NOT_ACTIVE',
  ATTEMPT_PAUSED: 'ATTEMPT_PAUSED',
  ATTEMPT_NOT_PAUSED: 'ATTEMPT_NOT_PAUSED',
  EXAM_TIME_EXPIRED: 'EXAM_TIME_EXPIRED',
  EXAM_ALREADY_SUBMITTED: 'EXAM_ALREADY_SUBMITTED',
  INVALID_ANSWER: 'INVALID_ANSWER',
  SECTION_ACCESS_DENIED: 'SECTION_ACCESS_DENIED',
  EXAM_NOT_READY: 'EXAM_NOT_READY',
  MOBILE_EXAM_NOT_ALLOWED: 'MOBILE_EXAM_NOT_ALLOWED',
  // My Exams (docs/my-exams-api.md)
  EXAM_NOT_UPCOMING: 'EXAM_NOT_UPCOMING',
  // Exam answer recovery (docs/exam-recovery-api.md)
  STALE_ANSWER_VERSION: 'STALE_ANSWER_VERSION',
  MAX_RESUMES_EXCEEDED: 'MAX_RESUMES_EXCEEDED',
  RESUME_NOT_ALLOWED: 'RESUME_NOT_ALLOWED',
  SESSION_ACTIVE_ELSEWHERE: 'SESSION_ACTIVE_ELSEWHERE',
  SESSION_REPLACED: 'SESSION_REPLACED',
  ACTIVE_EXAM_SESSION: 'ACTIVE_EXAM_SESSION',
  // Exam submission (docs/exam-submission-api.md)
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  THRESHOLD_NOT_REACHED: 'THRESHOLD_NOT_REACHED',
  // Exam evaluation (docs/exam-evaluation-api.md)
  ANSWER_KEY_VERSION_CONFLICT: 'ANSWER_KEY_VERSION_CONFLICT',
  RE_EVALUATION_IN_PROGRESS: 'RE_EVALUATION_IN_PROGRESS',
  RESULTS_NOT_READY: 'RESULTS_NOT_READY',
  // Student result view (docs/student-result-api.md)
  RESULT_NOT_PUBLISHED: 'RESULT_NOT_PUBLISHED',
  RESULT_DOWNLOAD_UNAVAILABLE: 'RESULT_DOWNLOAD_UNAVAILABLE',
  EVALUATION_IN_PROGRESS: 'EVALUATION_IN_PROGRESS',
  // Next-level eligibility (docs/level-eligibility-api.md)
  ALREADY_ELIGIBLE: 'ALREADY_ELIGIBLE',
  ELIGIBILITY_LOCKED: 'ELIGIBILITY_LOCKED',
  // Question bank review (docs/question-bank-api.md)
  QUESTION_REVIEW_LOCKED: 'QUESTION_REVIEW_LOCKED',
  // Study material library (docs/study-materials-api.md)
  STUDY_MATERIAL_NOT_FOUND: 'STUDY_MATERIAL_NOT_FOUND',
  STUDY_MATERIAL_CONFLICT: 'STUDY_MATERIAL_CONFLICT',
  STUDY_MATERIAL_ARCHIVED: 'STUDY_MATERIAL_ARCHIVED',
  STUDY_MATERIAL_TYPE_LOCKED: 'STUDY_MATERIAL_TYPE_LOCKED',
  STUDY_MATERIAL_CLASSIFICATION_INVALID: 'STUDY_MATERIAL_CLASSIFICATION_INVALID',
  STUDY_MATERIAL_NOT_PUBLISHABLE: 'STUDY_MATERIAL_NOT_PUBLISHABLE',
  STUDY_MATERIAL_FILE_REJECTED: 'STUDY_MATERIAL_FILE_REJECTED',
  STUDY_MATERIAL_VIDEO_URL_INVALID: 'STUDY_MATERIAL_VIDEO_URL_INVALID',
  STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED: 'STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED',
  // Message queue (docs/message-queue.md)
  DEAD_LETTER_ALREADY_HANDLED: 'DEAD_LETTER_ALREADY_HANDLED',
  DEAD_LETTER_NOT_REPLAYABLE: 'DEAD_LETTER_NOT_REPLAYABLE',
  // Level 3 (docs/level3-api.md)
  LEVEL2_NOT_PUBLISHED: 'LEVEL2_NOT_PUBLISHED',
  VENUE_HAS_ALLOCATIONS: 'VENUE_HAS_ALLOCATIONS',
  CAPACITY_BELOW_ALLOCATED: 'CAPACITY_BELOW_ALLOCATED',
  ATTENDANCE_NOT_CONFIRMED: 'ATTENDANCE_NOT_CONFIRMED',
  CONFIRMATION_CLOSED: 'CONFIRMATION_CLOSED',
  SLOT_OVERLAP: 'SLOT_OVERLAP',
  VENUE_INACTIVE: 'VENUE_INACTIVE',
  // Level 3 attendance and results (docs/level3-results-api.md)
  ATTENDANCE_ALREADY_MARKED: 'ATTENDANCE_ALREADY_MARKED',
  CORRECTION_REQUIRED: 'CORRECTION_REQUIRED',
  // Alerting and incidents (docs/alerting-operations-api.md)
  INVALID_STATUS_TRANSITION: 'INVALID_STATUS_TRANSITION',
  MAINTENANCE_WINDOW_INVALID: 'MAINTENANCE_WINDOW_INVALID',
  WRONG_SLOT: 'WRONG_SLOT',
  WRONG_EXAM: 'WRONG_EXAM',
  ADMIT_CARD_INVALID: 'ADMIT_CARD_INVALID',
  OUTSIDE_SCAN_WINDOW: 'OUTSIDE_SCAN_WINDOW',
  SLOT_NOT_COMPLETED: 'SLOT_NOT_COMPLETED',
  PENDING_ATTENDANCE: 'PENDING_ATTENDANCE',
  NOT_PRESENT: 'NOT_PRESENT',
  RESULT_ENTRY_CLOSED: 'RESULT_ENTRY_CLOSED',
  RESULT_FINALIZED: 'RESULT_FINALIZED',
  RESULT_PUBLISHED: 'RESULT_PUBLISHED',
  RESULTS_INCOMPLETE: 'RESULTS_INCOMPLETE',
  ATTENDANCE_NOT_FINALIZED: 'ATTENDANCE_NOT_FINALIZED',
  IMPORT_HAS_ERRORS: 'IMPORT_HAS_ERRORS',
  IMPORT_IN_PROGRESS: 'IMPORT_IN_PROGRESS',
  RESULTS_NOT_FINALIZED: 'RESULTS_NOT_FINALIZED',
  RANKING_NOT_READY: 'RANKING_NOT_READY',
  LEADERBOARD_HIDDEN: 'LEADERBOARD_HIDDEN',
  // Personalised improvement plan (docs/improvement-plan-api.md)
  IMPROVEMENT_PLAN_NOT_FOUND: 'IMPROVEMENT_PLAN_NOT_FOUND',
  IMPROVEMENT_PLAN_NOT_AVAILABLE: 'IMPROVEMENT_PLAN_NOT_AVAILABLE',
  PRACTICE_TEST_NOT_AVAILABLE: 'PRACTICE_TEST_NOT_AVAILABLE',
  PLAN_NOT_ACTIVE: 'PLAN_NOT_ACTIVE',
  ACTIVITY_NOT_ELIGIBLE: 'ACTIVITY_NOT_ELIGIBLE',
  // Certificates and scorecards (docs/certificates-api.md)
  CERTIFICATE_NOT_FOUND: 'CERTIFICATE_NOT_FOUND',
  CERTIFICATE_NOT_ISSUED: 'CERTIFICATE_NOT_ISSUED',
  CERTIFICATE_REVOKED: 'CERTIFICATE_REVOKED',
  CERTIFICATE_STATUS_CONFLICT: 'CERTIFICATE_STATUS_CONFLICT',
  TEMPLATE_VERSION_CONFLICT: 'TEMPLATE_VERSION_CONFLICT',
  DOWNLOAD_LINK_EXPIRED: 'DOWNLOAD_LINK_EXPIRED',
  // Leaderboard (docs/leaderboard-api.md)
  LEADERBOARD_NOT_PUBLISHED: 'LEADERBOARD_NOT_PUBLISHED',
  LEADERBOARD_FILTER_INVALID: 'LEADERBOARD_FILTER_INVALID',
  LEADERBOARD_CALCULATION_IN_PROGRESS: 'LEADERBOARD_CALCULATION_IN_PROGRESS',
  LEADERBOARD_NO_RESULTS: 'LEADERBOARD_NO_RESULTS',
  LEADERBOARD_CYCLE_UNKNOWN: 'LEADERBOARD_CYCLE_UNKNOWN',
  LEADERBOARD_VERSION_CONFLICT: 'LEADERBOARD_VERSION_CONFLICT',
  LEADERBOARD_RULES_CONFLICT: 'LEADERBOARD_RULES_CONFLICT',
  // Level 1 re-attempts (docs/reattempt-api.md)
  REATTEMPT_NOT_ELIGIBLE: 'REATTEMPT_NOT_ELIGIBLE',
  REGISTRATION_NOT_FOUND: 'REGISTRATION_NOT_FOUND',
  REGISTRATION_NOT_PAYABLE: 'REGISTRATION_NOT_PAYABLE',
  INSUFFICIENT_NEW_QUESTIONS: 'INSUFFICIENT_NEW_QUESTIONS',
  // Result review and publication (docs/result-review-api.md)
  PUBLISH_VALIDATION_FAILED: 'PUBLISH_VALIDATION_FAILED',
  REVIEW_TRANSITION_NOT_ALLOWED: 'REVIEW_TRANSITION_NOT_ALLOWED',
  RESULT_NOT_EVALUATED: 'RESULT_NOT_EVALUATED',
  PUBLICATION_ALREADY_SCHEDULED: 'PUBLICATION_ALREADY_SCHEDULED',
  PUBLICATION_NOT_SCHEDULED: 'PUBLICATION_NOT_SCHEDULED',
  // Engagement campaigns (docs/engagement-campaigns-api.md)
  CAMPAIGN_NOT_FOUND: 'CAMPAIGN_NOT_FOUND',
  CAMPAIGN_INVALID: 'CAMPAIGN_INVALID',
  CAMPAIGN_VERSION_CONFLICT: 'CAMPAIGN_VERSION_CONFLICT',
  CAMPAIGN_NAME_TAKEN: 'CAMPAIGN_NAME_TAKEN',
  ENGAGEMENT_NOTIFICATION_NOT_FOUND: 'ENGAGEMENT_NOTIFICATION_NOT_FOUND',
  ENGAGEMENT_EVENT_REJECTED: 'ENGAGEMENT_EVENT_REJECTED',
  MATERIAL_NOT_ELIGIBLE: 'MATERIAL_NOT_ELIGIBLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const STATUS_BY_CODE: Readonly<Record<ErrorCode, number>> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  HTTPS_REQUIRED: 403,
  ORIGIN_NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  UPSTREAM_ERROR: 502,
  SERVICE_UNAVAILABLE: 503,
  OTP_INVALID: 400,
  OTP_EXPIRED: 400,
  OTP_ALREADY_USED: 409,
  OTP_ATTEMPTS_EXCEEDED: 429,
  OTP_RESEND_COOLDOWN: 429,
  OTP_RESEND_LIMIT: 429,
  OTP_DELIVERY_FAILED: 502,
  CONTACT_VERIFICATION_REQUIRED: 403,
  INVALID_CREDENTIALS: 401,
  ACCOUNT_LOCKED: 423,
  ACCOUNT_DISABLED: 403,
  CAPTCHA_FAILED: 400,
  PASSWORD_RESET_INVALID: 400,
  CURRENT_PASSWORD_INCORRECT: 400,
  SCHOOL_CODE_TAKEN: 409,
  SCHOOL_NAME_TAKEN: 409,
  SCHOOL_INACTIVE: 409,
  ACCOUNT_ALREADY_EXISTS: 409,
  INVITATION_INVALID: 400,
  INVITATION_RESEND_COOLDOWN: 429,
  STUDENT_MERGE_CONFLICT: 409,
  STUDENT_MERGED: 409,
  CHANGE_REQUEST_DECIDED: 409,
  CHANGE_REQUEST_PENDING: 409,
  STUDENT_CONTACT_LOCKED: 409,
  LAST_ORGANIZATION_ADMIN: 409,
  ACTIVATION_ALREADY_COMPLETED: 409,
  ACTIVATION_RESEND_COOLDOWN: 429,
  BULK_UPLOAD_INVALID_FILE: 422,
  BULK_UPLOAD_STATE: 409,
  EXPORT_NOT_READY: 409,
  EXPORT_EXPIRED: 410,
  DAILY_PRACTICE_LIMIT_REACHED: 429,
  INSUFFICIENT_QUESTIONS: 422,
  EMAIL_TEMPLATE_EXISTS: 409,
  EMAIL_TEMPLATE_INVALID: 422,
  SMS_TEMPLATE_EXISTS: 409,
  SMS_TEMPLATE_INVALID: 422,
  CHANNEL_UNAVAILABLE: 409,
  EXAM_TEMPLATE_LOCKED: 409,
  EXAM_TEMPLATE_NOT_PUBLISHABLE: 422,
  FEE_PERIOD_OVERLAP: 409,
  COUPON_CODE_EXISTS: 409,
  COUPON_USAGE_LIMIT_BELOW_USED: 422,
  FEE_NOT_CONFIGURED: 404,
  COUPON_NOT_FOUND: 404,
  COUPON_EXPIRED: 422,
  COUPON_NOT_ELIGIBLE: 422,
  COUPON_USAGE_LIMIT_REACHED: 409,
  PAYMENT_ALREADY_COMPLETED: 409,
  PAYMENT_SIGNATURE_INVALID: 400,
  RECEIPT_NOT_READY: 409,
  ALREADY_REGISTERED: 409,
  REFUND_EXCEEDS_BALANCE: 409,
  PAYMENT_NOT_REFUNDABLE: 409,
  RECONCILIATION_IN_PROGRESS: 409,
  SLOT_FULL: 409,
  ALREADY_ASSIGNED: 409,
  SLOT_UNAVAILABLE: 409,
  REGISTRATION_CLOSED: 409,
  EVENT_CANCELLED: 409,
  EVENT_NOT_OPEN: 409,
  EVENT_LOCKED: 409,
  ALLOCATION_MODE_MISMATCH: 409,
  ASSIGNMENT_REJECTED: 422,
  NOT_ELIGIBLE: 403,
  EXAM_NOT_ELIGIBLE: 403,
  EVENT_NOT_SCHEDULABLE: 422,
  SLOT_HAS_ASSIGNMENTS: 409,
  SLOT_CAPACITY_BELOW_ASSIGNED: 409,
  RESCHEDULE_CONFLICTS_WITH_SLOTS: 409,
  ATTEMPT_NOT_FOUND: 404,
  STUDENT_NOT_FOUND: 404,
  SUPPORT_ACCESS_DISABLED: 403,
  QUESTION_NOT_FOUND: 404,
  ATTEMPT_NOT_ACTIVE: 409,
  ATTEMPT_PAUSED: 409,
  ATTEMPT_NOT_PAUSED: 409,
  EXAM_TIME_EXPIRED: 409,
  EXAM_ALREADY_SUBMITTED: 409,
  INVALID_ANSWER: 400,
  SECTION_ACCESS_DENIED: 403,
  EXAM_NOT_READY: 409,
  MOBILE_EXAM_NOT_ALLOWED: 403,
  EXAM_NOT_UPCOMING: 409,
  STALE_ANSWER_VERSION: 409,
  MAX_RESUMES_EXCEEDED: 403,
  RESUME_NOT_ALLOWED: 403,
  SESSION_ACTIVE_ELSEWHERE: 409,
  SESSION_REPLACED: 409,
  ACTIVE_EXAM_SESSION: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  THRESHOLD_NOT_REACHED: 409,
  ANSWER_KEY_VERSION_CONFLICT: 409,
  RE_EVALUATION_IN_PROGRESS: 409,
  RESULTS_NOT_READY: 409,
  RESULT_NOT_PUBLISHED: 409,
  RESULT_DOWNLOAD_UNAVAILABLE: 409,
  EVALUATION_IN_PROGRESS: 409,
  ALREADY_ELIGIBLE: 409,
  ELIGIBILITY_LOCKED: 409,
  QUESTION_REVIEW_LOCKED: 409,
  STUDY_MATERIAL_NOT_FOUND: 404,
  STUDY_MATERIAL_CONFLICT: 409,
  STUDY_MATERIAL_ARCHIVED: 409,
  STUDY_MATERIAL_TYPE_LOCKED: 409,
  STUDY_MATERIAL_CLASSIFICATION_INVALID: 422,
  STUDY_MATERIAL_NOT_PUBLISHABLE: 422,
  STUDY_MATERIAL_FILE_REJECTED: 422,
  STUDY_MATERIAL_VIDEO_URL_INVALID: 422,
  STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED: 403,
  DEAD_LETTER_ALREADY_HANDLED: 409,
  DEAD_LETTER_NOT_REPLAYABLE: 422,
  LEVEL2_NOT_PUBLISHED: 409,
  VENUE_HAS_ALLOCATIONS: 409,
  CAPACITY_BELOW_ALLOCATED: 409,
  ATTENDANCE_NOT_CONFIRMED: 409,
  CONFIRMATION_CLOSED: 409,
  SLOT_OVERLAP: 409,
  VENUE_INACTIVE: 409,
  ATTENDANCE_ALREADY_MARKED: 409,
  CORRECTION_REQUIRED: 403,
  INVALID_STATUS_TRANSITION: 409,
  MAINTENANCE_WINDOW_INVALID: 409,
  WRONG_SLOT: 409,
  WRONG_EXAM: 409,
  ADMIT_CARD_INVALID: 409,
  OUTSIDE_SCAN_WINDOW: 409,
  SLOT_NOT_COMPLETED: 409,
  PENDING_ATTENDANCE: 409,
  NOT_PRESENT: 409,
  RESULT_ENTRY_CLOSED: 409,
  RESULT_FINALIZED: 409,
  RESULT_PUBLISHED: 409,
  RESULTS_INCOMPLETE: 409,
  ATTENDANCE_NOT_FINALIZED: 409,
  IMPORT_HAS_ERRORS: 409,
  IMPORT_IN_PROGRESS: 409,
  RESULTS_NOT_FINALIZED: 409,
  RANKING_NOT_READY: 409,
  LEADERBOARD_HIDDEN: 403,
  IMPROVEMENT_PLAN_NOT_FOUND: 404,
  IMPROVEMENT_PLAN_NOT_AVAILABLE: 404,
  PRACTICE_TEST_NOT_AVAILABLE: 409,
  PLAN_NOT_ACTIVE: 409,
  ACTIVITY_NOT_ELIGIBLE: 422,
  CERTIFICATE_NOT_FOUND: 404,
  CERTIFICATE_NOT_ISSUED: 409,
  CERTIFICATE_REVOKED: 409,
  CERTIFICATE_STATUS_CONFLICT: 409,
  TEMPLATE_VERSION_CONFLICT: 409,
  DOWNLOAD_LINK_EXPIRED: 410,
  LEADERBOARD_NOT_PUBLISHED: 409,
  LEADERBOARD_FILTER_INVALID: 400,
  LEADERBOARD_CALCULATION_IN_PROGRESS: 409,
  LEADERBOARD_NO_RESULTS: 409,
  LEADERBOARD_CYCLE_UNKNOWN: 409,
  LEADERBOARD_VERSION_CONFLICT: 409,
  LEADERBOARD_RULES_CONFLICT: 409,
  REATTEMPT_NOT_ELIGIBLE: 409,
  REGISTRATION_NOT_FOUND: 404,
  REGISTRATION_NOT_PAYABLE: 409,
  INSUFFICIENT_NEW_QUESTIONS: 409,
  PUBLISH_VALIDATION_FAILED: 409,
  REVIEW_TRANSITION_NOT_ALLOWED: 409,
  RESULT_NOT_EVALUATED: 409,
  PUBLICATION_ALREADY_SCHEDULED: 409,
  PUBLICATION_NOT_SCHEDULED: 409,
  CAMPAIGN_NOT_FOUND: 404,
  CAMPAIGN_INVALID: 422,
  CAMPAIGN_VERSION_CONFLICT: 409,
  CAMPAIGN_NAME_TAKEN: 409,
  ENGAGEMENT_NOTIFICATION_NOT_FOUND: 404,
  ENGAGEMENT_EVENT_REJECTED: 400,
  MATERIAL_NOT_ELIGIBLE: 422,
};

/** Default client-safe messages. They never contain internal detail. */
export const DEFAULT_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  BAD_REQUEST: 'The request could not be processed.',
  VALIDATION_FAILED: 'The request contains invalid data.',
  UNAUTHENTICATED: 'Authentication is required.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  HTTPS_REQUIRED: 'HTTPS is required.',
  ORIGIN_NOT_ALLOWED: 'The request origin is not allowed.',
  NOT_FOUND: 'The requested resource was not found.',
  METHOD_NOT_ALLOWED: 'The method is not allowed for this resource.',
  CONFLICT: 'The request conflicts with the current state of the resource.',
  PAYLOAD_TOO_LARGE: 'The request body is too large.',
  UNSUPPORTED_MEDIA_TYPE: 'The request content type is not supported.',
  RATE_LIMITED: 'Too many requests. Please retry later.',
  INTERNAL_ERROR: 'An unexpected error occurred.',
  UPSTREAM_ERROR: 'A dependent service failed to respond correctly.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable.',
  OTP_INVALID: 'The verification code is incorrect.',
  OTP_EXPIRED: 'The verification code has expired. Request a new code.',
  OTP_ALREADY_USED: 'This contact detail has already been verified.',
  OTP_ATTEMPTS_EXCEEDED: 'Too many incorrect attempts. Request a new code.',
  OTP_RESEND_COOLDOWN: 'Please wait before requesting another code.',
  OTP_RESEND_LIMIT: 'The maximum number of new codes has been reached.',
  OTP_DELIVERY_FAILED: 'The verification code could not be sent. Please try again.',
  CONTACT_VERIFICATION_REQUIRED: 'Verify your email address and mobile number to continue.',
  INVALID_CREDENTIALS: 'The sign-in details are incorrect.',
  ACCOUNT_LOCKED: 'The account is temporarily locked after too many failed sign-in attempts.',
  ACCOUNT_DISABLED: 'This account cannot sign in. Contact support.',
  CAPTCHA_FAILED: 'The CAPTCHA check failed. Please complete it again.',
  PASSWORD_RESET_INVALID:
    'This reset link or code is invalid, has expired or has already been used. Request a new one.',
  CURRENT_PASSWORD_INCORRECT: 'The current password is incorrect.',
  SCHOOL_CODE_TAKEN: 'Another school already uses this school code.',
  SCHOOL_NAME_TAKEN: 'Another school already uses this name.',
  SCHOOL_INACTIVE: 'This school is deactivated. Activate it first.',
  ACCOUNT_ALREADY_EXISTS:
    'An account with this email address, mobile number or username already exists.',
  INVITATION_INVALID:
    'This invitation link is invalid, has expired or has already been used. Ask your administrator to send a new one.',
  INVITATION_RESEND_COOLDOWN:
    'The invitation was sent a moment ago. Please wait before sending it again.',
  STUDENT_MERGE_CONFLICT:
    'These accounts cannot be merged until the listed conflicts are resolved.',
  STUDENT_MERGED: 'This account was merged into another one and can no longer be changed.',
  CHANGE_REQUEST_DECIDED: 'This request has already been decided.',
  CHANGE_REQUEST_PENDING: 'A change request is already waiting for review.',
  LAST_ORGANIZATION_ADMIN:
    'The organization must keep at least one Organization Admin who can sign in.',
  STUDENT_CONTACT_LOCKED:
    'The email address and mobile number can be corrected only until the student activates the account.',
  ACTIVATION_ALREADY_COMPLETED: 'This student has already activated the account.',
  ACTIVATION_RESEND_COOLDOWN:
    'Activation instructions were sent a moment ago. Please wait before sending them again.',
  BULK_UPLOAD_INVALID_FILE: 'The file cannot be read as a student registration file.',
  BULK_UPLOAD_STATE: 'This upload cannot do that in its current state.',
  EXPORT_NOT_READY: 'This report is not ready to download.',
  EXPORT_EXPIRED: 'This report has expired and its file was deleted. Generate it again.',
  DAILY_PRACTICE_LIMIT_REACHED: 'You have reached your daily practice test limit.',
  INSUFFICIENT_QUESTIONS: 'There are not enough questions available for this practice test yet.',
  EMAIL_TEMPLATE_EXISTS:
    'A template for this event type and language already exists. Edit it instead.',
  EMAIL_TEMPLATE_INVALID:
    'This template cannot be activated until its placeholder problems are fixed.',
  SMS_TEMPLATE_EXISTS:
    'An SMS template for this event type and language already exists. Edit it instead.',
  SMS_TEMPLATE_INVALID:
    'This SMS template cannot be activated until its validation problems are fixed.',
  CHANNEL_UNAVAILABLE: 'This notification channel is not available on this platform.',
  EXAM_TEMPLATE_LOCKED:
    'This template version is published and can no longer be changed. Create a new version to change it.',
  EXAM_TEMPLATE_NOT_PUBLISHABLE:
    'This template cannot be published until its validation problems are fixed.',
  FEE_PERIOD_OVERLAP:
    'An active fee for this category and exam cycle already covers some of these dates.',
  COUPON_CODE_EXISTS: 'Another coupon already uses this code.',
  COUPON_USAGE_LIMIT_BELOW_USED:
    'The usage limit cannot be lower than the number of times the coupon has been used.',
  FEE_NOT_CONFIGURED: 'No registration fee is configured for you yet. Please contact support.',
  COUPON_NOT_FOUND: 'This coupon code is not valid.',
  COUPON_EXPIRED: 'This coupon code has expired or is not active yet.',
  COUPON_NOT_ELIGIBLE: 'This coupon code cannot be used for your registration.',
  COUPON_USAGE_LIMIT_REACHED: 'This coupon code has reached its usage limit.',
  PAYMENT_ALREADY_COMPLETED: 'The registration fee has already been paid.',
  PAYMENT_SIGNATURE_INVALID: 'The payment confirmation could not be verified.',
  RECEIPT_NOT_READY: 'The receipt is not available yet.',
  ALREADY_REGISTERED: 'You are already registered for this exam.',
  REFUND_EXCEEDS_BALANCE: 'The refund amount is more than the refundable balance of this payment.',
  PAYMENT_NOT_REFUNDABLE: 'This payment cannot be refunded in its current state.',
  RECONCILIATION_IN_PROGRESS: 'A reconciliation is already running for your organization.',
  SLOT_FULL: 'This slot is full.',
  ALREADY_ASSIGNED: 'This student is already assigned to this slot.',
  SLOT_UNAVAILABLE: 'This slot is not available.',
  REGISTRATION_CLOSED: 'Registration for this exam has closed.',
  EVENT_CANCELLED: 'This exam event has been cancelled.',
  EVENT_NOT_OPEN: 'Registration for this exam event is not open.',
  EVENT_LOCKED: 'This exam event can no longer be changed this way.',
  ALLOCATION_MODE_MISMATCH: 'This exam event does not allow slots to be allocated this way.',
  ASSIGNMENT_REJECTED: 'Some students cannot be assigned. Nothing was saved.',
  NOT_ELIGIBLE: 'You are not eligible for this exam event.',
  EXAM_NOT_ELIGIBLE: 'Student is not eligible to start this exam.',
  EVENT_NOT_SCHEDULABLE: 'This exam event cannot be scheduled until its problems are fixed.',
  SLOT_HAS_ASSIGNMENTS: 'Students are assigned to this slot. Move them first.',
  SLOT_CAPACITY_BELOW_ASSIGNED:
    'The capacity cannot be lower than the number of students already assigned.',
  RESCHEDULE_CONFLICTS_WITH_SLOTS: 'The new schedule does not fit the existing slots.',
  ATTEMPT_NOT_FOUND: 'This exam attempt was not found.',
  STUDENT_NOT_FOUND: 'This student was not found.',
  SUPPORT_ACCESS_DISABLED: 'Support lookups are not enabled for school administrators.',
  QUESTION_NOT_FOUND: 'This question is not part of your exam.',
  ATTEMPT_NOT_ACTIVE: 'This exam attempt is not active.',
  ATTEMPT_NOT_PAUSED: 'This exam attempt is not paused.',
  ATTEMPT_PAUSED: 'Your exam is paused for review. Please wait for a proctor to resume it.',
  EXAM_TIME_EXPIRED: 'The exam time has expired.',
  EXAM_ALREADY_SUBMITTED: 'This exam has already been submitted.',
  INVALID_ANSWER: 'This answer is not valid for the question.',
  SECTION_ACCESS_DENIED: 'You cannot open this section right now.',
  EXAM_NOT_READY: 'This exam is not ready yet. Please contact the organizer.',
  MOBILE_EXAM_NOT_ALLOWED:
    'This exam cannot be taken on a phone. Please use a tablet, laptop or desktop computer.',
  EXAM_NOT_UPCOMING: 'A calendar event is available only for an upcoming exam.',
  STALE_ANSWER_VERSION: 'A newer answer already exists on the server.',
  MAX_RESUMES_EXCEEDED: 'The maximum number of exam resumes has been reached.',
  RESUME_NOT_ALLOWED: 'This exam cannot be resumed from here.',
  SESSION_ACTIVE_ELSEWHERE: 'This exam is open in another window.',
  SESSION_REPLACED:
    'This exam is open in another window. Continue there, or reload to take it over.',
  ACTIVE_EXAM_SESSION:
    'You have an exam in progress on another device. Continue it there, or ask your administrator for help.',
  IDEMPOTENCY_KEY_REUSED: 'This request key was already used for a different request.',
  THRESHOLD_NOT_REACHED: 'The proctoring violation threshold has not been reached.',
  ANSWER_KEY_VERSION_CONFLICT: 'The answer key version is not the next one for this exam.',
  RE_EVALUATION_IN_PROGRESS: 'A re-evaluation of this exam is already in progress.',
  RESULTS_NOT_READY: 'The results are not ready to be published.',
  RESULT_NOT_PUBLISHED: 'Your result has not been published yet.',
  RESULT_DOWNLOAD_UNAVAILABLE: 'Result download is not available.',
  EVALUATION_IN_PROGRESS: 'Evaluations of this exam are still in progress.',
  ALREADY_ELIGIBLE: 'This student is already eligible for this exam.',
  ELIGIBILITY_LOCKED: 'This eligibility has already been used and cannot be changed.',
  QUESTION_REVIEW_LOCKED:
    'An approved question can only be activated or deactivated: exams may already use it.',
  STUDY_MATERIAL_NOT_FOUND: 'This study material was not found.',
  STUDY_MATERIAL_CONFLICT:
    'This study material was changed by someone else. Reload it and try again.',
  STUDY_MATERIAL_ARCHIVED: 'This study material is archived. Restore it first.',
  STUDY_MATERIAL_TYPE_LOCKED:
    'The type cannot be changed once the material has a file, link or content.',
  STUDY_MATERIAL_CLASSIFICATION_INVALID: 'The level, category, section or topic is not valid.',
  STUDY_MATERIAL_NOT_PUBLISHABLE:
    'This study material cannot be published until its problems are fixed.',
  STUDY_MATERIAL_FILE_REJECTED: 'This file cannot be accepted for this study material.',
  STUDY_MATERIAL_VIDEO_URL_INVALID: 'This video link is not allowed.',
  STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED: 'Downloading is not allowed for this study material.',
  DEAD_LETTER_ALREADY_HANDLED: 'This message has already been replayed or resolved.',
  DEAD_LETTER_NOT_REPLAYABLE:
    'This message cannot be replayed: it is not a valid message of a supported type and version.',
  LEVEL2_NOT_PUBLISHED: 'The Level 2 results are not published yet.',
  VENUE_HAS_ALLOCATIONS: 'Students are allocated to this venue. Reallocate them first.',
  CAPACITY_BELOW_ALLOCATED:
    'The capacity cannot be lower than the number of students already allocated.',
  ATTENDANCE_NOT_CONFIRMED: 'Confirm your attendance before downloading the admit card.',
  CONFIRMATION_CLOSED: 'Attendance confirmation is not open.',
  SLOT_OVERLAP: 'This slot overlaps another slot of the venue.',
  VENUE_INACTIVE: 'This venue is not active.',
  ATTENDANCE_ALREADY_MARKED: 'Attendance has already been marked for this student.',
  CORRECTION_REQUIRED: 'This change needs the correction permission (level3:correct).',
  INVALID_STATUS_TRANSITION: 'That status change is not allowed from the current status.',
  MAINTENANCE_WINDOW_INVALID: 'The maintenance window is not valid.',
  WRONG_SLOT: 'This admit card is for a different venue slot.',
  WRONG_EXAM: 'This admit card is for a different exam.',
  ADMIT_CARD_INVALID: 'This admit card is not valid.',
  OUTSIDE_SCAN_WINDOW: 'Attendance cannot be recorded outside the slot time.',
  SLOT_NOT_COMPLETED: 'The slot has not finished yet.',
  PENDING_ATTENDANCE: 'Some students still have pending attendance.',
  NOT_PRESENT: 'The student was not marked present.',
  RESULT_ENTRY_CLOSED: 'Result entry is not open.',
  RESULT_FINALIZED: 'The result is finalized and cannot be changed this way.',
  RESULT_PUBLISHED: 'The result is published and cannot be corrected.',
  RESULTS_INCOMPLETE: 'Some present students have no result yet.',
  ATTENDANCE_NOT_FINALIZED: 'Finalize the attendance first.',
  IMPORT_HAS_ERRORS: 'The import has invalid rows.',
  IMPORT_IN_PROGRESS: 'A result import is still being processed.',
  RESULTS_NOT_FINALIZED: 'Finalize the results first.',
  RANKING_NOT_READY: 'Calculate the ranking from the finalized results first.',
  LEADERBOARD_HIDDEN: 'The leaderboard is not available.',
  IMPROVEMENT_PLAN_NOT_FOUND: 'This improvement plan item was not found.',
  IMPROVEMENT_PLAN_NOT_AVAILABLE: 'An improvement plan is not available for you right now.',
  PRACTICE_TEST_NOT_AVAILABLE: 'This practice test is not available right now.',
  PLAN_NOT_ACTIVE: 'This plan is no longer active. Open your latest plan to keep going.',
  ACTIVITY_NOT_ELIGIBLE:
    'This activity cannot be counted yet. Spend a little more time with the material first.',
  CERTIFICATE_NOT_FOUND: 'No certificate was found with this number.',
  CERTIFICATE_NOT_ISSUED: 'This certificate is not ready for download yet.',
  CERTIFICATE_REVOKED: 'This certificate has been revoked.',
  CERTIFICATE_STATUS_CONFLICT: "This change is not allowed in the certificate's current status.",
  TEMPLATE_VERSION_CONFLICT:
    'This template was changed by someone else. Reload it and apply your changes again.',
  DOWNLOAD_LINK_EXPIRED: 'This download link has expired. Request the download again.',
  LEADERBOARD_NOT_PUBLISHED: 'Leaderboard is not available yet.',
  LEADERBOARD_FILTER_INVALID: 'This filter is not available for the selected leaderboard.',
  LEADERBOARD_CALCULATION_IN_PROGRESS:
    'Rankings are already being calculated for this level and cycle. Try again shortly.',
  LEADERBOARD_NO_RESULTS: 'There are no published results to rank yet.',
  LEADERBOARD_CYCLE_UNKNOWN: 'This exam has no start date, so its exam cycle is not known.',
  LEADERBOARD_VERSION_CONFLICT:
    'This ranking version can no longer be published. Reload the status and review the latest one.',
  LEADERBOARD_RULES_CONFLICT:
    'The ranking rules were changed by someone else. Reload them and apply your changes again.',
  REATTEMPT_NOT_ELIGIBLE: 'You cannot register for a re-attempt right now.',
  REGISTRATION_NOT_FOUND: 'This registration was not found.',
  REGISTRATION_NOT_PAYABLE: 'This registration does not need a payment right now.',
  INSUFFICIENT_NEW_QUESTIONS: 'There are not enough new questions available for this attempt.',
  PUBLISH_VALIDATION_FAILED: 'The results cannot be published yet.',
  REVIEW_TRANSITION_NOT_ALLOWED:
    'This decision is not possible for the result in its current state.',
  RESULT_NOT_EVALUATED: 'This attempt has not been evaluated yet, so it cannot be reviewed.',
  PUBLICATION_ALREADY_SCHEDULED:
    'A publication is already scheduled for this exam. Cancel it before scheduling another.',
  PUBLICATION_NOT_SCHEDULED: 'No publication is scheduled for this exam.',
  CAMPAIGN_NOT_FOUND: 'This campaign was not found.',
  CAMPAIGN_INVALID: 'This campaign is not configured correctly.',
  CAMPAIGN_VERSION_CONFLICT:
    'This campaign was changed by someone else. Reload it and apply your changes again.',
  CAMPAIGN_NAME_TAKEN: 'A campaign with this name already exists.',
  ENGAGEMENT_NOTIFICATION_NOT_FOUND: 'This notification was not found.',
  ENGAGEMENT_EVENT_REJECTED: 'This activity cannot be recorded.',
  MATERIAL_NOT_ELIGIBLE: 'This study material cannot be announced.',
};

/** A field-level problem. `field` is a path such as `body.email` or `query.page`. */
export interface ErrorDetail {
  readonly field?: string;
  readonly issue: string;
}

export interface AppErrorOptions {
  /** Client-safe message. Defaults to the code's standard message. */
  readonly message?: string;
  readonly details?: readonly ErrorDetail[];
  /** Internal cause. Logged, never sent to the client. */
  readonly cause?: unknown;
  /** Extra response headers, e.g. `Retry-After`. */
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * Internal reason for a denial (e.g. `missing-permission`, `school-out-of-scope`). Recorded in
   * the audit trail and logs, never sent to the client.
   */
  readonly reason?: string;
}

/**
 * The only error type business code should throw for expected failures. Its message and
 * details are sent to the client, so they must never contain secrets, SQL, stack traces or
 * other users' data. Anything else thrown becomes a generic 500.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details: readonly ErrorDetail[] | undefined;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly reason: string | undefined;

  constructor(code: ErrorCode, options: AppErrorOptions = {}) {
    super(options.message ?? DEFAULT_MESSAGES[code], { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.statusCode = STATUS_BY_CODE[code];
    this.details = options.details;
    this.headers = options.headers;
    this.reason = options.reason;
  }

  static badRequest(message?: string, details?: readonly ErrorDetail[]): AppError {
    return new AppError('BAD_REQUEST', { message, details });
  }

  static validation(details: readonly ErrorDetail[], message?: string): AppError {
    return new AppError('VALIDATION_FAILED', { message, details });
  }

  static unauthenticated(): AppError {
    return new AppError('UNAUTHENTICATED');
  }

  /** 403. Every FORBIDDEN response is recorded as an `auth.access.denied` audit event. */
  static forbidden(message?: string, reason?: string): AppError {
    return new AppError('FORBIDDEN', { message, reason });
  }

  /** Use for missing resources AND for resources outside the caller's tenant (no existence leak). */
  static notFound(resource = 'resource'): AppError {
    return new AppError('NOT_FOUND', { message: `The requested ${resource} was not found.` });
  }

  static conflict(message?: string): AppError {
    return new AppError('CONFLICT', { message });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
