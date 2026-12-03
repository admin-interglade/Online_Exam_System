import { ApiError } from '@/services/api/api-error';
import {
  type EligibilityFormOptions,
  type EligibilityOutcome,
  type EligibilityResult,
  type EnquiryReceipt,
  type ExamPublicStatus,
  type PublicExamSchedule,
  type PublicReference,
} from '@/types/public-site';
import { logger } from '@/utils/logger';

/*
 * Narrowing parsers for the PROPOSED public exam calendar and eligibility payloads
 * (README → Pending API contracts #15–#17). They copy only whitelisted public fields, so any
 * internal or administrative field the backend sends is dropped, and they reject anything
 * that is not clearly a published schedule.
 */

type UnknownRecord = Record<string, unknown>;

const PUBLIC_STATUSES: readonly ExamPublicStatus[] = [
  'upcoming',
  'registration-open',
  'registration-closed',
  'completed',
];
const OUTCOMES: readonly EligibilityOutcome[] = ['eligible', 'not-eligible', 'no-category'];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function readInstant(value: unknown): string | null {
  const text = readText(value);
  return text && !Number.isNaN(Date.parse(text)) ? text : null;
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

function readReference(value: unknown): PublicReference | null {
  if (!isRecord(value)) return null;
  const id = readText(value.id);
  const name = readText(value.name);
  return id && name ? { id, name } : null;
}

function readReferences(value: unknown): PublicReference[] {
  if (!Array.isArray(value)) return [];
  return value.map(readReference).filter((item): item is PublicReference => item !== null);
}

/** The backend's `{ data: … }` envelope, or the payload itself (labelled sample data). */
export function unwrapData(payload: unknown): unknown {
  return isRecord(payload) && 'data' in payload ? payload.data : payload;
}

function readItems(payload: unknown): unknown[] | null {
  const body = unwrapData(payload);
  if (Array.isArray(body)) return body as unknown[];
  if (isRecord(body) && Array.isArray(body.items)) return body.items as unknown[];
  return null;
}

function parseSchedule(value: unknown): PublicExamSchedule | null {
  if (!isRecord(value)) return null;
  // Defence in depth: the endpoint must only return published schedules.
  if (value.published !== true) return null;
  const status = PUBLIC_STATUSES.find((candidate) => candidate === value.status);
  const id = readText(value.id);
  const name = readText(value.name);
  const level = readReference(value.level);
  const examStartsAt = readInstant(value.examStartsAt);
  const examEndsAt = readInstant(value.examEndsAt);
  const registrationClosesAt = readInstant(value.registrationClosesAt);
  const timeZone = readText(value.timeZone);
  if (
    !status ||
    !id ||
    !name ||
    !level ||
    !examStartsAt ||
    !examEndsAt ||
    !registrationClosesAt ||
    !timeZone ||
    !isValidTimeZone(timeZone)
  ) {
    return null;
  }
  return {
    id,
    name,
    level,
    categories: readReferences(value.categories),
    examStartsAt,
    examEndsAt,
    registrationOpensAt: readInstant(value.registrationOpensAt),
    registrationClosesAt,
    timeZone,
    status,
    // A registration CTA is only ever shown on an explicit `true` for an open exam.
    canRegister: value.canRegister === true && status === 'registration-open',
  };
}

/** Published schedules; malformed or unpublished entries are skipped, never guessed. */
export function parseExamSchedules(payload: unknown): PublicExamSchedule[] {
  const items = readItems(payload);
  if (!items) throw new ApiError('unknown', { cause: 'Unexpected exam schedule payload' });
  const schedules = items
    .map(parseSchedule)
    .filter((item): item is PublicExamSchedule => item !== null);
  if (schedules.length !== items.length) {
    logger.warn('Skipped exam schedules that were unpublished or malformed', {
      skipped: items.length - schedules.length,
    });
  }
  return schedules;
}

export function parseEligibilityOptions(response: unknown): EligibilityFormOptions {
  const payload = unwrapData(response);
  if (!isRecord(payload)) {
    throw new ApiError('unknown', { cause: 'Unexpected eligibility options payload' });
  }
  return {
    grades: readReferences(payload.grades),
    examSpecific: payload.examSpecific === true,
    exams: readReferences(payload.exams),
  };
}

/**
 * The backend's decision, as-is. An "eligible" answer without a category is treated as a
 * broken response rather than shown with an invented category.
 */
export function parseEligibilityResult(response: unknown): EligibilityResult {
  const payload = unwrapData(response);
  const invalid = () => new ApiError('unknown', { cause: 'Unexpected eligibility payload' });
  if (!isRecord(payload)) throw invalid();
  const outcome = OUTCOMES.find((candidate) => candidate === payload.outcome);
  const explanation = readText(payload.explanation);
  if (!outcome || !explanation) throw invalid();

  const reference = outcome === 'eligible' ? readReference(payload.category) : null;
  if (outcome === 'eligible' && !reference) throw invalid();
  const description =
    isRecord(payload.category) && reference ? readText(payload.category.description) : null;

  return {
    outcome,
    category: reference ? { ...reference, description } : null,
    explanation,
    nextSteps: Array.isArray(payload.nextSteps)
      ? payload.nextSteps.map(readText).filter((step): step is string => step !== null)
      : [],
    canRegister: outcome === 'eligible' && payload.canRegister === true,
  };
}

/**
 * Confirmation of a saved enquiry (OES-32): `{ success: true, data: { reference_no } }`.
 * Anything without an explicit `success: true` is treated as not saved.
 */
export function parseEnquiryReceipt(payload: unknown): EnquiryReceipt {
  if (!isRecord(payload) || payload.success !== true) {
    throw new ApiError('unknown', { cause: 'Enquiry was not confirmed as saved' });
  }
  const data = isRecord(payload.data) ? payload.data : {};
  return { referenceNo: readText(data.reference_no) };
}
