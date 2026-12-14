import { normalizeApiError } from '@/services/api/api-error';
import {
  type AlertEvent,
  type CheckStatus,
  type ExamDashboard,
  type IncidentCreate,
  type LifecycleStatus,
  type MaintenanceInput,
  type Severity,
} from '@/types/operations';
import { type Tone } from '@/types/ui';
import { safeHttpsUrl } from '@/utils/safe-url';

/** Pure logic of the operations screens (no React, no network). */

export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

interface Label {
  readonly label: string;
  readonly tone: Tone;
}

export const SEVERITY_TEXT: Readonly<Record<Severity, Label>> = {
  P0: { label: 'P0 Critical', tone: 'error' },
  P1: { label: 'P1 High', tone: 'warning' },
  P2: { label: 'P2 Medium', tone: 'info' },
  P3: { label: 'P3 Low', tone: 'neutral' },
};

export const STATUS_TEXT: Readonly<Record<LifecycleStatus, Label>> = {
  TRIGGERED: { label: 'Triggered', tone: 'error' },
  ACKNOWLEDGED: { label: 'Acknowledged', tone: 'warning' },
  INVESTIGATING: { label: 'Investigating', tone: 'info' },
  MITIGATED: { label: 'Mitigated', tone: 'info' },
  RESOLVED: { label: 'Resolved', tone: 'success' },
};

export const CHECK_TEXT: Readonly<Record<CheckStatus, Label>> = {
  ok: { label: 'Healthy', tone: 'success' },
  warn: { label: 'Warning', tone: 'warning' },
  fail: { label: 'Failing', tone: 'error' },
  skipped: { label: 'Not checked', tone: 'neutral' },
};

export const WINDOW_STATE_TEXT: Readonly<Record<string, Label>> = {
  NONE: { label: 'Normal monitoring', tone: 'neutral' },
  NORMAL: { label: 'Normal monitoring', tone: 'neutral' },
  SCHEDULED: { label: 'Exam window scheduled', tone: 'info' },
  PREPARING: { label: 'Preparing for an exam', tone: 'info' },
  ACTIVE: { label: 'Exam window active: stricter alerting is on', tone: 'warning' },
  GRACE: { label: 'Exam ended: grace period', tone: 'info' },
  DONE: { label: 'Exam window finished', tone: 'neutral' },
};

export const SEVERITY_OPTIONS = (['P0', 'P1', 'P2', 'P3'] as const).map((value) => ({
  value,
  label: SEVERITY_TEXT[value].label,
}));

export const STATUS_OPTIONS = (
  ['TRIGGERED', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED'] as const
).map((value) => ({ value, label: STATUS_TEXT[value].label }));

export const ENVIRONMENT_OPTIONS = [
  { value: 'production', label: 'Production' },
  { value: 'staging', label: 'Staging' },
  { value: 'development', label: 'Development' },
];

export const ALERT_RANGE_OPTIONS = [
  { value: '1h', label: 'Last hour' },
  { value: '6h', label: 'Last 6 hours' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
];

export const DASHBOARD_RANGE_OPTIONS = [
  { value: '15m', label: 'Last 15 minutes' },
  { value: '1h', label: 'Last hour' },
  { value: '6h', label: 'Last 6 hours' },
];

// ---- Formatting ---------------------------------------------------------------------------

export function formatInstant(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatNumber(value: number | null, digits = 0): string {
  if (value === null) return '—';
  return value.toLocaleString(undefined, { maximumFractionDigits: digits });
}

/** A rate the server sends as a fraction (0.012) or a percentage is shown as a percentage. */
export function formatPercent(value: number | null): string {
  if (value === null) return '—';
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
}

export function formatMs(value: number | null): string {
  if (value === null) return '—';
  return `${Math.round(value).toLocaleString()} ms`;
}

export function formatAge(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 1) return '<1 s';
  if (seconds < 60) return `${String(Math.round(seconds))} s`;
  if (seconds < 3600) return `${String(Math.floor(seconds / 60))} min`;
  return `${String(Math.floor(seconds / 3600))} h ${String(Math.floor((seconds % 3600) / 60))} min`;
}

/** How long ago an instant was, for "updated 12 s ago". */
export function secondsSince(value: string, now: Date = new Date()): number | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.max(0, Math.round((now.getTime() - date.getTime()) / 1000));
}

export function formatDuration(from: string | null, to: string | null): string {
  if (!from) return '—';
  const start = new Date(from).getTime();
  const end = to ? new Date(to).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return '—';
  return formatAge(Math.max(0, (end - start) / 1000));
}

// ---- Links (https only) -------------------------------------------------------------------

export interface SafeLink {
  readonly label: string;
  readonly href: string;
}

type LinkKey = 'dashboardUrl' | 'logsUrl' | 'traceUrl' | 'errorUrl' | 'runbookUrl';

const LINK_LABELS = [
  ['dashboardUrl', 'Dashboard'],
  ['logsUrl', 'Logs'],
  ['traceUrl', 'Traces'],
  ['errorUrl', 'Error issue'],
  ['runbookUrl', 'Runbook'],
] as const;

/** Only absolute https links become clickable; anything else is dropped. */
export function safeLinks(links: Partial<Record<LinkKey, string | null>>): SafeLink[] {
  const result: SafeLink[] = [];
  for (const [key, label] of LINK_LABELS) {
    const href = safeHttpsUrl(links[key]);
    if (href) result.push({ label, href });
  }
  return result;
}

// ---- Incident transitions -----------------------------------------------------------------

const ORDER: readonly LifecycleStatus[] = [
  'TRIGGERED',
  'ACKNOWLEDGED',
  'INVESTIGATING',
  'MITIGATED',
  'RESOLVED',
];

/**
 * Statuses an incident can move to: forward only, except that a resolved one can be reopened
 * to investigating (that needs a note). The server validates the move again.
 */
export function nextStatuses(current: LifecycleStatus): LifecycleStatus[] {
  if (current === 'RESOLVED') return ['INVESTIGATING'];
  return ORDER.filter((status) => ORDER.indexOf(status) > ORDER.indexOf(current));
}

export function isReopen(from: LifecycleStatus, to: LifecycleStatus): boolean {
  return from === 'RESOLVED' && to !== 'RESOLVED';
}

// ---- Validation (the server validates everything again) -----------------------------------

export const NOTE_MAX = 1000;
export const TITLE_MAX = 200;
export const TEXT_MAX = 2000;
export const FOLLOW_UP_MAX = 20;
export const FOLLOW_UP_LENGTH = 300;

export function validateNote(value: string, required: boolean): string | undefined {
  const note = value.trim();
  if (required && note.length < 3) return 'Enter a note of at least 3 characters.';
  if (note.length > NOTE_MAX) return `Keep the note to ${String(NOTE_MAX)} characters.`;
  return undefined;
}

export interface IncidentCreateValues {
  title: string;
  severity: Severity | null;
  affectedService: string;
  affectedFunctionality: string;
}

export function validateIncidentCreate(
  values: IncidentCreateValues,
): Partial<Record<keyof IncidentCreateValues, string>> {
  const errors: Partial<Record<keyof IncidentCreateValues, string>> = {};
  const title = values.title.trim();
  if (title.length < 3) errors.title = 'Enter a title of at least 3 characters.';
  if (title.length > TITLE_MAX) errors.title = `Keep the title to ${String(TITLE_MAX)} characters.`;
  if (!values.severity) errors.severity = 'Choose a severity.';
  return errors;
}

export function incidentCreateInput(
  values: IncidentCreateValues,
  alertId: string | null,
): IncidentCreate {
  const service = values.affectedService.trim();
  const functionality = values.affectedFunctionality.trim();
  // The server refuses a null here: a field with nothing to say is left out.
  return {
    title: values.title.trim(),
    severity: values.severity ?? 'P2',
    ...(service === '' ? {} : { affectedService: service }),
    ...(functionality === '' ? {} : { affectedFunctionality: functionality }),
    ...(alertId === null ? {} : { alertId }),
  };
}

/** One follow-up action per line, blank lines dropped. */
export function parseFollowUps(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

export function validateFollowUps(value: string): string | undefined {
  const lines = parseFollowUps(value);
  if (lines.length > FOLLOW_UP_MAX)
    return `Use at most ${String(FOLLOW_UP_MAX)} follow-up actions.`;
  if (lines.some((line) => line.length > FOLLOW_UP_LENGTH)) {
    return `Keep each follow-up action to ${String(FOLLOW_UP_LENGTH)} characters.`;
  }
  return undefined;
}

/** A Jira issue key such as OES-123. */
export function validateJiraKey(value: string): string | undefined {
  const key = value.trim();
  if (key === '') return undefined;
  return /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/.test(key) ? undefined : 'Use a key such as OES-123.';
}

/** A runbook is named by its file in docs/runbooks, such as exam-outage. */
export function validateRunbook(value: string): string | undefined {
  const runbook = value.trim();
  if (runbook === '') return undefined;
  return /^[a-z0-9][a-z0-9-]{1,60}$/.test(runbook)
    ? undefined
    : 'Use a runbook file name such as exam-outage.';
}

export interface MaintenanceValues {
  title: string;
  scope: string;
  startsAt: string;
  endsAt: string;
  /** Alert names to mute, comma separated; empty mutes the whole scope. */
  suppress: string;
}

export const SCOPE_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,79}$/;

export function parseSuppress(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

export function validateMaintenance(
  values: MaintenanceValues,
  now: Date = new Date(),
): Partial<Record<keyof MaintenanceValues, string>> {
  const errors: Partial<Record<keyof MaintenanceValues, string>> = {};
  if (values.title.trim().length < 3) errors.title = 'Enter a title of at least 3 characters.';
  if (!SCOPE_PATTERN.test(values.scope.trim())) {
    errors.scope = 'Use lower-case letters, digits, . _ or -, for example exam-api or all.';
  }
  const names = parseSuppress(values.suppress);
  if (names.length > 50 || names.some((entry) => entry.length > 120)) {
    errors.suppress = 'Use at most 50 alert names of up to 120 characters.';
  }
  const start = new Date(values.startsAt);
  const end = new Date(values.endsAt);
  if (values.startsAt === '' || Number.isNaN(start.getTime())) errors.startsAt = 'Choose a start.';
  if (values.endsAt === '' || Number.isNaN(end.getTime())) errors.endsAt = 'Choose an end.';
  if (!errors.startsAt && !errors.endsAt) {
    if (end.getTime() <= start.getTime()) errors.endsAt = 'The end must be after the start.';
    else if (end.getTime() <= now.getTime()) errors.endsAt = 'The end must be in the future.';
  }
  return errors;
}

export function maintenanceInput(values: MaintenanceValues): MaintenanceInput {
  return {
    title: values.title.trim(),
    scope: values.scope.trim(),
    startsAt: new Date(values.startsAt).toISOString(),
    endsAt: new Date(values.endsAt).toISOString(),
    suppress: parseSuppress(values.suppress),
  };
}

/** `datetime-local` wants `YYYY-MM-DDTHH:mm` in local time. */
export function toLocalInput(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function validateMinutes(value: string, label: string, max = 1440): string | undefined {
  if (!/^\d+$/.test(value.trim())) return `${label} must be a whole number of minutes.`;
  if (Number(value) > max) return `${label} can be at most ${String(max)} minutes.`;
  return undefined;
}

export function validateThreshold(value: string): string | undefined {
  if (!/^\d+(\.\d{1,3})?$/.test(value.trim())) return 'Use a positive number.';
  return undefined;
}

// ---- Exam dashboard -----------------------------------------------------------------------

export type TileTone = 'neutral' | 'success' | 'warning' | 'error';

/** Failure and error rates: green below 1 %, amber to 5 %, red above. Display only. */
export function rateTone(rate: number | null): TileTone {
  if (rate === null) return 'neutral';
  if (rate >= 5) return 'error';
  if (rate >= 1) return 'warning';
  return 'success';
}

export function checkTone(status: string | null): TileTone {
  if (status === null) return 'neutral';
  const value = status.toLowerCase();
  if (['ok', 'healthy', 'up', 'ready'].includes(value)) return 'success';
  if (['degraded', 'warn', 'warning'].includes(value)) return 'warning';
  if (['disabled', 'skipped'].includes(value)) return 'neutral';
  return 'error';
}

export function queueTone(depth: number, dlq: number): TileTone {
  if (dlq > 0) return 'error';
  return depth > 1000 ? 'warning' : 'success';
}

export function windowLabel(dashboard: ExamDashboard): Label {
  return (
    WINDOW_STATE_TEXT[dashboard.window.state.toUpperCase()] ?? {
      label: dashboard.window.state,
      tone: 'neutral',
    }
  );
}

export function timelineLabel(event: AlertEvent): string {
  return event.type.replaceAll('_', ' ').toLowerCase();
}

// ---- Failures -----------------------------------------------------------------------------

export interface OpsFailure {
  readonly title: string;
  readonly message: string;
  readonly issues: readonly string[];
}

export type OpsAction = 'load' | 'save' | 'acknowledge' | 'status' | 'delete' | 'readiness';

/** What a failed call says to the admin: never a stack trace, never server internals. */
export function describeOpsFailure(error: unknown, action: OpsAction): OpsFailure {
  const api = normalizeApiError(error);
  const issues = api.fieldErrors.map((entry) => entry.issue);
  const reference = api.correlationId ? ` (Reference: ${api.correlationId})` : '';
  switch (api.code) {
    case 'FORBIDDEN':
      return {
        title: 'Not allowed',
        message: 'Your account cannot do this. Ask a portal administrator.',
        issues,
      };
    case 'NOT_FOUND':
      return {
        title: 'Not found',
        message: 'This record no longer exists. Go back and refresh.',
        issues,
      };
    case 'CONFLICT':
    case 'INVALID_TRANSITION':
      return {
        title: 'Not possible now',
        message:
          'This record changed or the move is not allowed from its current state. Reload and try again.',
        issues,
      };
    case 'VALIDATION_FAILED':
      return { title: 'Check the details', message: 'Some details need fixing.', issues };
    default:
      break;
  }
  const verb: Record<OpsAction, string> = {
    load: 'load this information',
    save: 'save the changes',
    acknowledge: 'acknowledge the alert',
    status: 'change the status',
    delete: 'delete this',
    readiness: 'run the readiness check',
  };
  return {
    title: 'Something went wrong',
    message: `We could not ${verb[action]}. Try again in a moment.${reference}`,
    issues,
  };
}
