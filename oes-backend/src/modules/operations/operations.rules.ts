import { createHash } from 'node:crypto';

import { sanitizeString } from '../../observability/log-sanitizer.js';

import {
  LIFECYCLE,
  type LifecycleStatus,
  type ProfileLevel,
  type ProfileMode,
  type ReadinessOverall,
  SEVERITIES,
  type Severity,
  type WindowState,
} from './operations.tables.js';

/**
 * Pure rules of alerting and incident response (docs/alerting-operations-api.md): effective
 * thresholds by mode, severity, the lifecycle, the exam-window state machine, the Alertmanager
 * payload normalization (allow-listed, sanitized, https links only), and the arithmetic of the
 * exam dashboard. Nothing here touches the database.
 */

// --- severity and thresholds -------------------------------------------------------------------

/** An exam-related alert is one severity higher while an exam window is on (P0 stays P0). */
export function bumpSeverity(
  severity: Severity,
  options: { examRelated: boolean; windowActive: boolean },
): Severity {
  if (!options.examRelated || !options.windowActive) return severity;
  const index = SEVERITIES.indexOf(severity);
  return SEVERITIES[Math.max(0, index - 1)] ?? severity;
}

export interface ProfileValue {
  readonly alertKey: string;
  readonly mode: ProfileMode;
  readonly level: ProfileLevel;
  readonly threshold: number;
  readonly forSeconds: number;
  readonly enabled: boolean;
}

/**
 * The threshold in force: the exam value while an exam window is on (when the alert has one and
 * it is enabled), else the normal value. `undefined` when the level is not configured or is off.
 */
export function effectiveThreshold(
  profiles: readonly ProfileValue[],
  alertKey: string,
  level: ProfileLevel,
  windowActive: boolean,
): ProfileValue | undefined {
  const find = (mode: ProfileMode) =>
    profiles.find(
      (item) => item.alertKey === alertKey && item.level === level && item.mode === mode,
    );
  const exam = windowActive ? find('exam') : undefined;
  const chosen = exam?.enabled ? exam : find('normal');
  return chosen?.enabled ? chosen : undefined;
}

// --- lifecycle -----------------------------------------------------------------------------------

const ORDER = new Map<LifecycleStatus, number>(LIFECYCLE.map((status, index) => [status, index]));

export type TransitionKind = 'alert' | 'incident';

/**
 * Forward moves only (a step may be skipped). The same status is accepted (idempotent). A resolved
 * incident may be reopened to INVESTIGATING (the caller requires a note); a resolved alert cannot,
 * because a firing alert that comes back is a new alert.
 */
export function transitionAllowed(
  from: LifecycleStatus,
  to: LifecycleStatus,
  kind: TransitionKind,
): boolean {
  if (from === to) return true;
  if (from === 'RESOLVED') return kind === 'incident' && to === 'INVESTIGATING';
  return (ORDER.get(to) ?? 0) > (ORDER.get(from) ?? 0);
}

export function isReopen(from: LifecycleStatus, to: LifecycleStatus): boolean {
  return from === 'RESOLVED' && to !== 'RESOLVED';
}

export function incidentNumber(year: number, sequence: number): string {
  return `INC-${String(year)}-${String(sequence).padStart(4, '0')}`;
}

export function isOpen(status: LifecycleStatus): boolean {
  return status !== 'RESOLVED';
}

// --- exam-window state machine ---------------------------------------------------------------------

const MINUTE = 60_000;

/**
 * SCHEDULED, then PREPARING from `prep` minutes before the start (the exam profile turns on),
 * ACTIVE from the start to the end, GRACE for `grace` minutes after the end, then DONE (normal
 * monitoring is restored).
 */
export function examWindowState(
  now: Date,
  window: { start: Date; end: Date; prepMinutes: number; graceMinutes: number },
): WindowState {
  const at = now.getTime();
  const start = window.start.getTime();
  const end = window.end.getTime();
  if (at < start - window.prepMinutes * MINUTE) return 'SCHEDULED';
  if (at < start) return 'PREPARING';
  if (at < end) return 'ACTIVE';
  if (at < end + window.graceMinutes * MINUTE) return 'GRACE';
  return 'DONE';
}

/** The states in which the exam alert profile is on. */
export function profileOn(state: WindowState): boolean {
  return state === 'PREPARING' || state === 'ACTIVE' || state === 'GRACE';
}

/** The most significant state of several windows, for the one gauge: ACTIVE before PREPARING... */
export function overallWindowState(states: readonly WindowState[]): WindowState | 'NONE' {
  for (const state of ['ACTIVE', 'PREPARING', 'GRACE', 'SCHEDULED', 'DONE'] as const) {
    if (states.includes(state)) return state;
  }
  return 'NONE';
}

// --- maintenance -----------------------------------------------------------------------------------

export interface MaintenanceLike {
  readonly scope: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly status: 'SCHEDULED' | 'CANCELLED';
}

export function maintenanceActive(window: MaintenanceLike, now: Date): boolean {
  return window.status === 'SCHEDULED' && window.startsAt <= now && now < window.endsAt;
}

/**
 * Security and critical availability alerts are never suppressed by maintenance: they carry the
 * labels `security="true"` or `availability="critical"` (set in the rule files).
 */
export function protectedFromSuppression(labels: Readonly<Record<string, string>>): boolean {
  return labels.security === 'true' || labels.availability === 'critical';
}

// --- Alertmanager payload --------------------------------------------------------------------------

/** The labels kept from an alert: low-cardinality, no instance addresses, no ids. */
export const LABEL_ALLOW_LIST = [
  'alertname',
  'alert_key',
  'severity',
  'service',
  'environment',
  'route',
  'queue',
  'provider',
  'component',
  'category',
  'exam_mode',
  'maintenance_scope',
  'security',
  'availability',
] as const;

export const LINK_KEYS = [
  'dashboard_url',
  'logs_url',
  'trace_url',
  'error_url',
  'runbook_url',
] as const;

export interface NormalizedAlert {
  readonly fingerprint: string;
  readonly status: 'firing' | 'resolved';
  readonly alertname: string;
  readonly severity: Severity;
  readonly service: string | null;
  readonly environment: string | null;
  readonly route: string | null;
  readonly summary: string;
  readonly description: string;
  readonly currentValue: string | null;
  readonly threshold: string | null;
  readonly labels: Readonly<Record<string, string>>;
  readonly links: Readonly<Record<string, string>>;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly escalationLevel: number;
  readonly pagerdutyUrl: string | null;
}

const SEVERITY_WORDS: Readonly<Record<string, Severity>> = {
  p0: 'P0',
  p1: 'P1',
  p2: 'P2',
  p3: 'P3',
  critical: 'P0',
  high: 'P1',
  warning: 'P2',
  info: 'P3',
};

export function parseSeverity(value: unknown): Severity {
  return (
    (typeof value === 'string' ? SEVERITY_WORDS[value.trim().toLowerCase()] : undefined) ?? 'P2'
  );
}

const text = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const clean = sanitizeString(value)
    .replace(/\p{Cc}/gu, ' ')
    .trim();
  return clean === '' ? null : clean.slice(0, max);
};

/** Only an https URL is kept (a link in an alert opens in the operator's browser). */
export function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
    return url.toString();
  } catch {
    return null;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function dateOf(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 2000) return null;
  return date;
}

/** A fingerprint of the identifying labels when Alertmanager did not send one. */
export function fingerprintOf(labels: Readonly<Record<string, string>>): string {
  const keys = Object.keys(labels).sort();
  const body = keys.map((key) => `${key}=${labels[key] ?? ''}`).join('\n');
  return createHash('sha256').update(body).digest('hex').slice(0, 32);
}

/**
 * Turns one Alertmanager alert into the stored shape, or `null` when it is unusable (no
 * alertname). Labels are allow-listed, every string is sanitized and cut, links must be https.
 */
export function normalizeAlert(raw: unknown, groupStatus?: string): NormalizedAlert | null {
  if (!isRecord(raw)) return null;
  const labelsIn = isRecord(raw.labels) ? raw.labels : {};
  const annotations = isRecord(raw.annotations) ? raw.annotations : {};
  const alertname = text(labelsIn.alertname, 120);
  if (!alertname) return null;

  const labels: Record<string, string> = {};
  for (const key of LABEL_ALLOW_LIST) {
    const value = text(labelsIn[key], 80);
    if (value) labels[key] = value;
  }
  const links: Record<string, string> = {};
  for (const key of LINK_KEYS) {
    const url = safeHttpsUrl(annotations[key]);
    if (url) links[key] = url;
  }
  const status =
    (typeof raw.status === 'string' ? raw.status : groupStatus) === 'resolved'
      ? 'resolved'
      : 'firing';
  const fingerprint =
    typeof raw.fingerprint === 'string' && /^[A-Za-z0-9_-]{4,128}$/.test(raw.fingerprint)
      ? raw.fingerprint
      : fingerprintOf({ ...labels });
  const endsAt = dateOf(raw.endsAt);
  const escalation = Number(text(annotations.escalation_level, 3) ?? '0');
  return {
    fingerprint,
    status,
    alertname,
    severity: parseSeverity(labelsIn.severity),
    service: labels.service ?? null,
    environment: labels.environment ?? null,
    route: labels.route ?? null,
    summary: text(annotations.summary, 300) ?? alertname,
    description: text(annotations.description, 1000) ?? '',
    currentValue: text(annotations.current_value, 40),
    threshold: text(annotations.threshold, 40),
    labels,
    links,
    startsAt: dateOf(raw.startsAt) ?? new Date(),
    endsAt: status === 'resolved' ? (endsAt ?? new Date()) : null,
    escalationLevel:
      Number.isInteger(escalation) && escalation >= 0 && escalation <= 9 ? escalation : 0,
    pagerdutyUrl: safeHttpsUrl(annotations.pagerduty_url),
  };
}

export const MAX_WEBHOOK_ALERTS = 200;

/** The alerts of an Alertmanager v4 webhook body, normalized; unusable ones are skipped. */
export function normalizeWebhook(body: unknown): { alerts: NormalizedAlert[]; skipped: number } {
  if (!isRecord(body) || !Array.isArray(body.alerts)) return { alerts: [], skipped: 0 };
  const groupStatus = typeof body.status === 'string' ? body.status : undefined;
  const alerts: NormalizedAlert[] = [];
  let skipped = 0;
  for (const raw of (body.alerts as unknown[]).slice(0, MAX_WEBHOOK_ALERTS)) {
    const alert = normalizeAlert(raw, groupStatus);
    if (alert) alerts.push(alert);
    else skipped += 1;
  }
  return { alerts, skipped };
}

// --- readiness ---------------------------------------------------------------------------------------

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'skipped';

export interface ReadinessResult {
  readonly name: string;
  readonly status: CheckStatus;
  readonly message: string;
  readonly durationMs: number;
}

export function overallReadiness(results: readonly ReadinessResult[]): ReadinessOverall {
  if (results.some((item) => item.status === 'fail')) return 'fail';
  if (results.some((item) => item.status === 'warn')) return 'warn';
  return 'ok';
}

/** Days until a certificate expires, rounded down (negative once expired). */
export function daysRemaining(validTo: Date, now: Date): number {
  return Math.floor((validTo.getTime() - now.getTime()) / 86_400_000);
}

/** warn from 30 days, fail from 7 days (the ticket's warning and critical thresholds). */
export function certificateStatus(days: number): CheckStatus {
  if (days <= 7) return 'fail';
  if (days <= 30) return 'warn';
  return 'ok';
}

// --- dashboard arithmetic ----------------------------------------------------------------------------

export interface BucketSnapshot {
  /** Upper bounds in ms (the last may be Infinity), cumulative counts. */
  readonly bounds: readonly number[];
  readonly cumulative: readonly number[];
}

/** The quantile of a histogram delta (`now` minus `before`), linearly interpolated in the bucket. */
export function quantileFromDelta(
  now: BucketSnapshot,
  before: BucketSnapshot | undefined,
  quantile: number,
): number | null {
  const counts = now.cumulative.map((value, index) => value - (before?.cumulative[index] ?? 0));
  const total = counts[counts.length - 1] ?? 0;
  if (total <= 0) return null;
  const target = quantile * total;
  let previousCount = 0;
  let previousBound = 0;
  for (let index = 0; index < counts.length; index += 1) {
    const count = counts[index] ?? 0;
    const bound = now.bounds[index] ?? Infinity;
    if (count >= target) {
      if (!Number.isFinite(bound)) return Math.round(previousBound);
      const inBucket = count - previousCount;
      const fraction = inBucket <= 0 ? 1 : (target - previousCount) / inBucket;
      return Math.round(previousBound + (bound - previousBound) * fraction);
    }
    previousCount = count;
    previousBound = Number.isFinite(bound) ? bound : previousBound;
  }
  return Math.round(previousBound);
}

/** A rate per minute from two counter totals; null when there is no usable interval. */
export function perMinute(delta: number, seconds: number): number | null {
  if (seconds <= 0 || delta < 0) return null;
  return Math.round((delta / seconds) * 60 * 100) / 100;
}

/** A percentage of `part` in `total`, two decimals; null when nothing happened. */
export function percentOf(part: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((part / total) * 10_000) / 100;
}

export function rangeSeconds(range: '15m' | '1h' | '6h'): number {
  return range === '15m' ? 900 : range === '1h' ? 3600 : 21_600;
}
