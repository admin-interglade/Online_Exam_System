import {
  bool,
  count,
  list,
  nullableText,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import {
  type AttemptSummary,
  type AttemptTimeline,
  type MetadataValue,
  type StudentAttempts,
  type SupportAttempt,
  type SupportStudent,
  type TimelineEvent,
  type TimelineLinks,
  type TimelinePagination,
} from '@/types/admin-support';

/*
 * Strict readers for the support lookup responses (docs/admin-support-api.md). A missing id,
 * time or count is a broken response and becomes an ApiError. An event type or status the app
 * does not know is kept as the server's text, so a newer backend never hides an event.
 */

const MAX_METADATA_ENTRIES = 20;
const MAX_TEXT = 300;

function shortText(value: unknown): string {
  return text(value).slice(0, MAX_TEXT);
}

function nullableShortText(value: unknown): string | null {
  const read = nullableText(value);
  return read === null ? null : read.slice(0, MAX_TEXT);
}

/** Only scalar values are kept: anything nested is not something the screen should render. */
function readMetadata(value: unknown): Record<string, MetadataValue> {
  if (value === null || value === undefined) return {};
  const raw = record(value);
  const result: Record<string, MetadataValue> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (Object.keys(result).length >= MAX_METADATA_ENTRIES) break;
    if (entry === null || typeof entry === 'boolean') result[key] = entry;
    else if (typeof entry === 'number' && Number.isFinite(entry)) result[key] = entry;
    else if (typeof entry === 'string') result[key] = entry.slice(0, MAX_TEXT);
  }
  return result;
}

function readStudent(value: unknown): SupportStudent {
  const raw = record(value);
  return {
    studentId: text(raw.studentId),
    displayName: shortText(raw.displayName),
    schoolName: nullableShortText(raw.schoolName),
    categoryName: nullableShortText(raw.categoryName),
  };
}

function readAttempt(value: unknown): SupportAttempt {
  const raw = record(value);
  return {
    attemptId: text(raw.attemptId),
    examId: text(raw.examId),
    examName: nullableShortText(raw.examName),
    examLevel: shortText(raw.examLevel),
    attemptNumber:
      raw.attemptNumber === null || raw.attemptNumber === undefined
        ? null
        : count(raw.attemptNumber),
    status: shortText(raw.status),
    startedAt: nullableText(raw.startedAt),
    submittedAt: nullableText(raw.submittedAt),
  };
}

export function parseStudentAttempts(payload: unknown): StudentAttempts {
  return parseEnvelope(payload, 'student attempts', (data) => {
    const raw = record(data);
    return {
      student: readStudent(raw.student),
      attempts: list(raw.attempts ?? []).map(readAttempt),
      truncated: raw.truncated === undefined ? false : bool(raw.truncated),
    };
  });
}

function readSummary(value: unknown): AttemptSummary {
  const raw = record(value);
  return {
    attemptId: text(raw.attemptId),
    studentId: text(raw.studentId),
    examId: text(raw.examId),
    examName: nullableShortText(raw.examName),
    examLevel: shortText(raw.examLevel),
    status: shortText(raw.status),
    startedAt: nullableText(raw.startedAt),
    submittedAt: nullableText(raw.submittedAt),
  };
}

function readEvent(value: unknown): TimelineEvent {
  const raw = record(value);
  const occurredAt = text(raw.occurredAt);
  if (Number.isNaN(new Date(occurredAt).getTime())) throw new ShapeError();
  return {
    id: text(raw.id),
    occurredAt,
    type: shortText(raw.type),
    status: shortText(raw.status),
    title: shortText(raw.title),
    description: nullableShortText(raw.description),
    correlationId: nullableShortText(raw.correlationId),
    requestId: nullableShortText(raw.requestId),
    service: nullableShortText(raw.service),
    source: nullableShortText(raw.source),
    metadata: readMetadata(raw.metadata),
  };
}

/** The contract names the page size `limit`; `pageSize` is accepted as the project's usual name. */
function readPagination(value: unknown): TimelinePagination {
  const raw = record(value);
  return {
    page: count(raw.page),
    limit: count(raw.limit ?? raw.pageSize),
    totalItems: count(raw.totalItems),
    totalPages: count(raw.totalPages),
  };
}

function readLinks(value: unknown): TimelineLinks {
  if (value === null || value === undefined) {
    return { dashboardUrl: null, logsUrl: null, traceUrl: null, errorUrl: null };
  }
  const raw = record(value);
  return {
    dashboardUrl: nullableText(raw.dashboardUrl),
    logsUrl: nullableText(raw.logsUrl),
    traceUrl: nullableText(raw.traceUrl),
    errorUrl: nullableText(raw.errorUrl),
  };
}

export function parseAttemptTimeline(payload: unknown): AttemptTimeline {
  return parseEnvelope(payload, 'attempt timeline', (data) => {
    const raw = record(data);
    return {
      attempt: readSummary(raw.attempt),
      items: list(raw.items ?? []).map(readEvent),
      pagination: readPagination(raw.pagination),
      links: readLinks(raw.links),
    };
  });
}
