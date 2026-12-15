import { type Role, ROLES } from '../../common/constants/roles.js';

/**
 * Role → permission matrix (OES-1 RBAC story). This is the single source of truth:
 * docs/rbac.md shows it as a table, migration 202612020007 seeds it into `role_permissions`, and
 * the PostgreSQL test suite checks that the database matches it. To change a grant, edit this
 * file AND add a migration that applies the same change (a test fails until both agree).
 *
 * A permission says WHICH ACTION a role may perform. The DATA SCOPE it applies to comes from the
 * role (see `DATA_SCOPE_BY_ROLE`) and is enforced by `requireScope` and tenant-scoped services:
 * a SCHOOL_ADMIN with `students:read` reads only their school's students, and a STUDENT with
 * `results:read` reads only their own results.
 *
 * Visitor is not a role: anonymous requests reach only routes marked `// PUBLIC:`.
 */
export interface PermissionDefinition {
  readonly code: `${string}:${string}`;
  readonly description: string;
  readonly roles: readonly Role[];
}

const { STUDENT, SCHOOL_ADMIN, PORTAL_ADMIN, ORGANIZATION_ADMIN } = ROLES;
const ADMINS = [ORGANIZATION_ADMIN, PORTAL_ADMIN, SCHOOL_ADMIN] as const;
const CENTRAL = [ORGANIZATION_ADMIN, PORTAL_ADMIN] as const;
const EVERYONE = [...ADMINS, STUDENT] as const;

export const PERMISSION_MATRIX: readonly PermissionDefinition[] = [
  // Dashboards (OES-35)
  { code: 'student-dashboard:view', description: 'Open the student dashboard', roles: [STUDENT] },
  // Student profile and notifications (R8, R9; migration 202612030002). R8 uses `students:read`.
  {
    code: 'student-profile:update',
    description: 'Update own contact details, address and photo',
    roles: [STUDENT],
  },
  { code: 'notifications:read', description: 'View own notifications', roles: [STUDENT] },
  {
    code: 'notifications:update',
    description: 'Mark own notifications as read',
    roles: [STUDENT],
  },
  {
    code: 'school-admin-dashboard:view',
    description: 'Open the school admin dashboard',
    roles: [SCHOOL_ADMIN],
  },
  {
    code: 'portal-admin-dashboard:view',
    description: 'Open the portal admin dashboard',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'organization-admin-dashboard:view',
    description: 'Open the organization admin dashboard',
    roles: [ORGANIZATION_ADMIN],
  },
  // Organization and schools
  { code: 'organization:read', description: 'View organization details', roles: CENTRAL },
  {
    code: 'organization:manage',
    description: 'Change organization details',
    roles: [ORGANIZATION_ADMIN],
  },
  { code: 'schools:read', description: 'View schools', roles: ADMINS },
  { code: 'schools:manage', description: 'Create, change and deactivate schools', roles: CENTRAL },
  // Users and students
  { code: 'users:read', description: 'View user accounts', roles: ADMINS },
  {
    code: 'users:manage',
    description: 'Create, change and disable admin accounts and roles',
    roles: [ORGANIZATION_ADMIN],
  },
  { code: 'students:read', description: 'View student profiles', roles: EVERYONE },
  { code: 'students:manage', description: 'Change student profiles and status', roles: ADMINS },
  { code: 'student-categories:read', description: 'View student categories', roles: ADMINS },
  {
    code: 'student-categories:manage',
    description: 'Create and change student categories',
    roles: CENTRAL,
  },
  // Exams
  { code: 'exams:read', description: 'View exams and exam levels', roles: EVERYONE },
  {
    code: 'exams:manage',
    description: 'Create, schedule and publish exams and exam levels',
    roles: CENTRAL,
  },
  {
    code: 'exam-slots:assign',
    description: 'Assign eligible students to exam slots (school admins: own school only)',
    roles: [ORGANIZATION_ADMIN, PORTAL_ADMIN, SCHOOL_ADMIN],
  },
  {
    code: 'exam-slots:select',
    description: 'Choose an exam slot for oneself',
    roles: [STUDENT],
  },
  { code: 'questions:read', description: 'View question banks', roles: CENTRAL },
  { code: 'questions:manage', description: 'Create and change questions', roles: CENTRAL },
  // Question bank review (migration 202612250001)
  {
    code: 'questions:review',
    description: 'Approve or reject questions in the question bank',
    roles: CENTRAL,
  },
  { code: 'attempts:take', description: 'Start and submit exam attempts', roles: [STUDENT] },
  { code: 'attempts:read', description: 'View exam attempts', roles: EVERYONE },
  {
    code: 'attempts:force-submit',
    description: 'Force-submit a running exam attempt (proctoring action)',
    roles: CENTRAL,
  },
  {
    code: 'logging:manage',
    description: 'Read and temporarily change the runtime log level (audited)',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'operations:read',
    description: 'View alerts, incidents, exam-window monitoring and readiness checks',
    roles: CENTRAL,
  },
  {
    code: 'operations:manage',
    description: 'Acknowledge alerts, manage incidents, maintenance windows and alert thresholds',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'support:read',
    description: "Look up a student's exam attempts and an attempt's event timeline",
    roles: ADMINS,
  },
  {
    code: 'level3:correct',
    description: 'Correct finalized Level 3 attendance and results',
    roles: CENTRAL,
  },
  { code: 'results:read', description: 'View results and performance', roles: EVERYONE },
  { code: 'results:publish', description: 'Compute, override and publish results', roles: CENTRAL },
  // Payments
  { code: 'payments:create', description: 'Pay registration and exam fees', roles: [STUDENT] },
  { code: 'payments:read', description: 'View payments and transactions', roles: EVERYONE },
  {
    code: 'payments:refund',
    description: 'Refund payments',
    roles: [ORGANIZATION_ADMIN],
  },
  // Payment reconciliation (migration 202612090002)
  {
    code: 'payments:reconcile',
    description: 'View reconciliation runs and mismatches; start a reconciliation',
    roles: [ORGANIZATION_ADMIN],
  },
  // Study materials
  { code: 'study-materials:read', description: 'View study materials', roles: EVERYONE },
  {
    code: 'study-materials:manage',
    description: 'Upload and change study materials',
    roles: CENTRAL,
  },
  // Proctoring
  { code: 'proctoring:read', description: 'View proctoring snapshots and events', roles: ADMINS },
  {
    code: 'proctoring:review',
    description: 'Review and decide on proctoring flags',
    roles: CENTRAL,
  },
  // Public website enquiries (OES-32, migration 202612020012)
  {
    code: 'contact-requests:read',
    description: 'View contact and enquiry requests',
    roles: CENTRAL,
  },
  {
    code: 'contact-requests:manage',
    description: 'Change the follow-up status of enquiries',
    roles: CENTRAL,
  },
  // Email templates and notification history (migration 202612070001)
  {
    code: 'email-templates:read',
    description: 'View email templates and their versions',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'email-templates:manage',
    description: 'Create, change, activate, deactivate and test email templates',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'email-notifications:read',
    description: 'View email notification history and delivery details',
    roles: CENTRAL,
  },
  { code: 'email-history:read', description: 'View own email history', roles: [STUDENT] },
  // SMS and WhatsApp notifications (migration 202612070002)
  {
    code: 'message-templates:read',
    description: 'View SMS and WhatsApp templates',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'message-templates:manage',
    description: 'Create, change, activate and deactivate SMS templates; map WhatsApp templates',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'message-notifications:read',
    description: 'View SMS and WhatsApp notification metrics, history and delivery details',
    roles: CENTRAL,
  },
  {
    code: 'message-notifications:retry',
    description: 'Re-queue a failed SMS or WhatsApp notification',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'notification-channels:read',
    description: 'View notification channel configuration and health',
    roles: CENTRAL,
  },
  {
    code: 'notification-channels:manage',
    description: 'Change notification channel configuration',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'notification-preferences:manage',
    description: 'View and change own notification preferences',
    roles: [STUDENT],
  },
  {
    code: 'notification-history:read',
    description: 'View own SMS and WhatsApp notification history',
    roles: [STUDENT],
  },
  // Broadcast announcements and exam reminders (migration 202612070003)
  {
    code: 'broadcasts:read',
    description: 'View broadcast announcements, their delivery statistics and failed deliveries',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'broadcasts:manage',
    description:
      'Create, schedule, change and cancel broadcast announcements; configure exam reminders',
    roles: [PORTAL_ADMIN],
  },
  // Study material library (migration 202612170001)
  // `study-materials:read` and `:manage` come from the OES-1 matrix above (the library routes also
  // require the PORTAL_ADMIN role). Students get their own permission.
  {
    code: 'study-materials:view',
    description: 'Browse, open and download published study materials',
    roles: [STUDENT],
  },
  // Personalised improvement plan (migration 202612180001)
  {
    code: 'improvement-plan:view',
    description: 'View own improvement plan, recommendations and progress',
    roles: [STUDENT],
  },
  // Certificates and scorecards (migration 202612180001, docs/certificates-api.md)
  {
    code: 'certificates:read',
    description: 'View issued certificates, their history and templates',
    roles: CENTRAL,
  },
  {
    code: 'certificates:manage',
    description: 'Regenerate and revoke certificates; retry failed generation',
    roles: CENTRAL,
  },
  {
    code: 'certificate-templates:manage',
    description: 'Create, version, activate and deactivate certificate templates',
    roles: CENTRAL,
  },
  // Level 1 re-attempts (migration 202612190001, docs/reattempt-api.md)
  {
    code: 'reattempt-rules:read',
    description: 'View the Level 1 re-attempt rules and their versions',
    roles: [PORTAL_ADMIN, ORGANIZATION_ADMIN],
  },
  {
    code: 'reattempt-rules:manage',
    description: 'Change the Level 1 re-attempt rules and approve re-attempts',
    roles: [PORTAL_ADMIN],
  },
  {
    code: 'reattempt:use',
    description: 'Check re-attempt eligibility and register for a re-attempt',
    roles: [STUDENT],
  },
  // Engagement campaigns and reminders (migration 202612230001, docs/engagement-campaigns-api.md)
  {
    code: 'engagement-campaigns:read',
    description: 'View engagement campaigns and their runs',
    roles: CENTRAL,
  },
  {
    code: 'engagement-campaigns:manage',
    description: 'Create, change, pause and resume engagement campaigns',
    roles: CENTRAL,
  },
  {
    code: 'engagement-metrics:read',
    description: 'View engagement campaign metrics',
    roles: CENTRAL,
  },
  {
    code: 'engagement:use',
    description: 'Use engagement notifications, communication preferences and reminders',
    roles: [STUDENT],
  },
  // Reporting, audit, configuration
  { code: 'reports:read', description: 'View reports', roles: ADMINS },
  { code: 'audit-logs:read', description: 'View the audit trail', roles: [ORGANIZATION_ADMIN] },
  // Configuration service (ADR 0011, migration 202612030003)
  {
    code: 'configuration:read',
    description: 'View system configuration and its change history',
    roles: CENTRAL,
  },
  { code: 'configuration:manage', description: 'Change system configuration', roles: CENTRAL },
  {
    code: 'system-settings:read',
    description: 'View system settings',
    roles: [ORGANIZATION_ADMIN],
  },
  {
    code: 'system-settings:manage',
    description: 'Create, change and delete system settings',
    roles: [ORGANIZATION_ADMIN],
  },
  // Message queue operations (migration 202612180001, docs/message-queue.md)
  {
    code: 'queues:read',
    description: 'View queue depth, consumers and dead-lettered messages',
    roles: [ORGANIZATION_ADMIN],
  },
  {
    code: 'queues:manage',
    description: 'Replay or resolve dead-lettered messages',
    roles: [ORGANIZATION_ADMIN],
  },
];

/** The data each role may reach, whatever the permission. Enforced by `requireScope`. */
export const DATA_SCOPE_BY_ROLE: Readonly<Record<Role, 'organization' | 'school' | 'self'>> = {
  ORGANIZATION_ADMIN: 'organization',
  PORTAL_ADMIN: 'organization',
  SCHOOL_ADMIN: 'school',
  STUDENT: 'self',
};

/** Permission codes granted to a role, from the matrix. */
export function permissionsForRole(role: Role): string[] {
  return PERMISSION_MATRIX.filter((entry) => entry.roles.includes(role)).map((entry) => entry.code);
}
