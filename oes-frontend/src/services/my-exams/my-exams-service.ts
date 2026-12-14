import { apiRequestWithHeaders, http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { MY_EXAMS_ENDPOINTS } from '@/services/endpoints';
import {
  type CalendarFile,
  ELIGIBILITY_STATUSES,
  type MyExams,
  type MyExamsList,
  type MyExamsPagination,
  type MyExamsQuery,
  type PastExam,
  QUALIFICATION_STATUSES,
  REGISTRATION_STATUSES,
  RESULT_STATUSES,
  type ResumedAttempt,
  START_ACTIONS,
  UPCOMING_STATUSES,
  type UpcomingExam,
} from '@/types/my-exams';

export const MY_EXAMS_QUERY_KEY = ['student', 'my-exams'] as const;

export function myExamsQueryKey(query: MyExamsQuery) {
  return [...MY_EXAMS_QUERY_KEY, query] as const;
}

/** A finite number or null; anything else is a broken response. */
function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

function nullableCount(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

function readPagination(value: unknown): MyExamsPagination {
  const raw = record(value);
  return {
    page: count(raw.page),
    limit: count(raw.limit),
    total: count(raw.total),
    totalPages: count(raw.totalPages),
  };
}

export function readUpcoming(value: unknown): UpcomingExam {
  const raw = record(value);
  const action =
    raw.action === null || raw.action === undefined ? null : oneOf(raw.action, START_ACTIONS);
  const canStart = bool(raw.canStart);
  return {
    examId: text(raw.examId),
    examName: text(raw.examName),
    level: text(raw.level),
    levelName: text(raw.levelName),
    examDate: text(raw.examDate),
    startTime: text(raw.startTime),
    endTime: text(raw.endTime),
    timezone: text(raw.timezone),
    startAt: text(raw.startAt),
    endAt: text(raw.endAt),
    durationMinutes: count(raw.durationMinutes),
    slotLabel: nullableText(raw.slotLabel),
    status: oneOf(raw.status, UPCOMING_STATUSES),
    registrationStatus: oneOf(raw.registrationStatus, REGISTRATION_STATUSES),
    eligibilityStatus: oneOf(raw.eligibilityStatus, ELIGIBILITY_STATUSES),
    // Never offer an action the server did not name, whatever the flag says.
    canStart: canStart && action !== null,
    action: canStart ? action : null,
    attemptId: nullableText(raw.attemptId),
    message: nullableText(raw.message),
  };
}

export function readPast(value: unknown): PastExam {
  const raw = record(value);
  const resultStatus = oneOf(raw.resultStatus, RESULT_STATUSES);
  const published = resultStatus === 'PUBLISHED';
  const attemptId = nullableText(raw.attemptId);
  const qualification =
    raw.qualificationStatus === null || raw.qualificationStatus === undefined
      ? null
      : oneOf(raw.qualificationStatus, QUALIFICATION_STATUSES);
  return {
    examId: text(raw.examId),
    attemptId,
    attemptNumber: nullableCount(raw.attemptNumber),
    examName: text(raw.examName),
    level: text(raw.level),
    levelName: text(raw.levelName),
    examDate: nullableText(raw.examDate),
    submittedAt: nullableText(raw.submittedAt),
    // Defence in depth: marks of a result that is not published are dropped even if sent.
    score: published ? nullableNumber(raw.score) : null,
    totalMarks: published ? nullableNumber(raw.totalMarks) : null,
    percentage: published ? nullableNumber(raw.percentage) : null,
    resultStatus,
    qualificationStatus: published ? qualification : null,
    hasResult: published && attemptId !== null && bool(raw.hasResult),
    hasScorecard: published && attemptId !== null && bool(raw.hasScorecard),
  };
}

function readList<T>(value: unknown, read: (item: unknown) => T): MyExamsList<T> | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return { items: list(raw.items).map(read), pagination: readPagination(raw.pagination) };
}

export function parseMyExams(payload: unknown): MyExams {
  return parseEnvelope(payload, 'my exams', (data) => {
    const raw = record(data);
    const filters = record(raw.filters);
    return {
      serverTime: text(raw.serverTime),
      timezone: text(raw.timezone),
      upcoming: readList(raw.upcoming, readUpcoming),
      past: readList(raw.past, readPast),
      filters: {
        levels: list(filters.levels).map((item) => {
          const level = record(item);
          return { level: text(level.level), levelName: text(level.levelName) };
        }),
        examCycles: list(filters.examCycles).map(text),
      },
    };
  });
}

export function parseResumedAttempt(payload: unknown): ResumedAttempt {
  return parseEnvelope(payload, 'exam attempt', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      examId: text(raw.examId),
      resumed: bool(raw.resumed),
    };
  });
}

/**
 * The file name from `Content-Disposition` (`filename="…"` or RFC 5987 `filename*=`), reduced
 * to safe characters; null when the header is missing or unusable.
 */
export function fileNameFromDisposition(header: string | undefined): string | null {
  if (!header) return null;
  const extended = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header)?.[1];
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header)?.[1];
  let name = extended ?? plain;
  if (!name) return null;
  try {
    name = decodeURIComponent(name);
  } catch {
    // Keep the raw value: it is sanitized below either way.
  }
  const safe = name
    .replace(/[/\\]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '');
  return safe.length > 0 && safe.length <= 120 ? safe : null;
}

/** `exam.ics` style fallback when the server's name is not readable (e.g. a cross-origin header). */
export function fallbackCalendarName(examName: string): string {
  const slug = examName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'exam'}.ics`;
}

/**
 * My Exams (student). Every call throws ApiError. The start is a write: it is never retried by
 * the client, and the server re-checks every rule (and returns the running attempt instead of
 * creating another).
 */
export const myExamsService = {
  async fetchMyExams(query: MyExamsQuery, signal?: AbortSignal): Promise<MyExams> {
    const params: Record<string, string | number> = {
      tab: query.tab,
      page: query.page,
      limit: query.limit,
    };
    if (query.level) params.level = query.level;
    if (query.examCycle) params.examCycle = query.examCycle;
    if (query.q) params.q = query.q;
    return parseMyExams(await http.get<unknown>(MY_EXAMS_ENDPOINTS.list, { params, signal }));
  },

  /** Continue: the server returns the running attempt after re-checking eligibility. */
  async resumeExam(examId: string, clientRequestId: string): Promise<ResumedAttempt> {
    return parseResumedAttempt(
      await http.post<unknown>(MY_EXAMS_ENDPOINTS.start(examId), {
        consentConfirmed: true,
        clientRequestId,
      }),
    );
  },

  /** The server's calendar file. Anything that is not an iCalendar body is refused. */
  async downloadCalendar(examId: string, examName: string): Promise<CalendarFile> {
    const { data, headers } = await apiRequestWithHeaders({
      url: MY_EXAMS_ENDPOINTS.calendar(examId),
      method: 'GET',
      responseType: 'blob',
      headers: { Accept: 'text/calendar' },
    });
    if (!(data instanceof Blob) || (data.type !== '' && !data.type.includes('calendar'))) {
      throw new ApiError('unknown', { cause: 'Calendar response was not an iCalendar file' });
    }
    const blob = data.type === '' ? new Blob([data], { type: 'text/calendar' }) : data;
    return {
      blob,
      fileName:
        fileNameFromDisposition(headers['content-disposition']) ?? fallbackCalendarName(examName),
    };
  },
};
