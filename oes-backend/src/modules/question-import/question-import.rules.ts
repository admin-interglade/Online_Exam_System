/**
 * Pure rules of the bulk question import (no database, no HTTP): template columns, answer and
 * marks parsing, image reference checks and duplicate classification.
 */

export const IMPORT_FIELDS = [
  'category',
  'complexity',
  'question_text',
  'answer_text',
  'answer_type',
  'marks',
  'explanation',
  'image_reference',
  'topic',
  'exam_level',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const REQUIRED_FIELDS: readonly ImportField[] = [
  'category',
  'complexity',
  'question_text',
  'answer_text',
  'answer_type',
  'marks',
];

export const COMPLEXITIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type Complexity = (typeof COMPLEXITIES)[number];
export const ANSWER_TYPES = ['INTEGER', 'NEGATIVE', 'DECIMAL', 'FRACTION'] as const;
export type AnswerType = (typeof ANSWER_TYPES)[number];

/** Limits of one import. The page shows the file limits; the backend enforces all of them. */
export const IMPORT_LIMITS = {
  maxFileBytes: 5 * 1024 * 1024,
  maxZipBytes: 25 * 1024 * 1024,
  maxRows: 1000,
  maxQuestionTextLength: 5000,
  maxExplanationLength: 5000,
  maxAnswerTextLength: 50,
  maxMarks: 1000,
  maxImageReferenceLength: 500,
  /** Same bound as the question bank's topic field. */
  maxTopicLength: 100,
  maxImageBytes: 2 * 1024 * 1024,
  maxZipEntries: 1000,
  maxZipTotalBytes: 60 * 1024 * 1024,
  /** Existing questions compared with, per import (a safety cap, not a business limit). */
  maxDuplicateCandidates: 20_000,
} as const;

/**
 * Questions start here; question bank review (`/admin/questions/review`) moves them on. An import
 * may save them as APPROVED instead only with `autoApprove`, the `questions:review` permission
 * and the `questions.import-auto-approve` setting on (see `AUTO_APPROVE_SETTING_KEY`).
 */
export const IMPORTED_REVIEW_STATUS = 'PENDING_REVIEW' as const;
export const AUTO_APPROVED_REVIEW_STATUS = 'APPROVED' as const;
export type ImportedReviewStatus =
  typeof IMPORTED_REVIEW_STATUS | typeof AUTO_APPROVED_REVIEW_STATUS;
/** System setting (catalog category QUESTIONS) that allows `autoApprove`; off by default. */
export const AUTO_APPROVE_SETTING_KEY = 'questions.import-auto-approve';
/** Permission an importer needs, besides the setting, to save questions as APPROVED. */
export const REVIEW_PERMISSION = 'questions:review';
export const REVIEW_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Rows starting like this in the template are examples and are ignored. */
export const EXAMPLE_MARKER = '[EXAMPLE]';

const HEADER_ALIASES: Readonly<Record<string, ImportField>> = {
  category: 'category',
  category_id: 'category',
  category_code: 'category',
  complexity: 'complexity',
  question_text: 'question_text',
  answer_text: 'answer_text',
  answer_type: 'answer_type',
  marks: 'marks',
  explanation: 'explanation',
  image_reference: 'image_reference',
  topic: 'topic',
  exam_level: 'exam_level',
  exam_level_code: 'exam_level',
  level: 'exam_level',
  level_code: 'exam_level',
};

/** Maps a header cell ("Question Text *", "category_id") to a field, or `null` when unknown. */
export function headerField(header: string): ImportField | null {
  const key = header
    .replace(/\*/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return HEADER_ALIASES[key] ?? null;
}

// --- answers and marks --------------------------------------------------------------------------

export interface ParsedAnswer {
  readonly value: number;
  readonly numerator?: number;
  readonly denominator?: number;
}

const INTEGER = /^\d{1,15}$/;
const NEGATIVE = /^-[1-9]\d{0,14}$/;
const DECIMAL = /^-?\d{1,15}\.\d{1,8}$/;
const FRACTION = /^(-?\d{1,15})\/(\d{1,15})$/;

/** Checks `answer_text` against its `answer_type`; the error text is shown to the author. */
export function parseAnswer(
  type: AnswerType,
  text: string,
): { ok: true; answer: ParsedAnswer } | { ok: false; issue: string } {
  if (text.length > IMPORT_LIMITS.maxAnswerTextLength) {
    return {
      ok: false,
      issue: `The answer is longer than ${String(IMPORT_LIMITS.maxAnswerTextLength)} characters.`,
    };
  }
  switch (type) {
    case 'INTEGER':
      return INTEGER.test(text)
        ? { ok: true, answer: { value: Number(text) } }
        : {
            ok: false,
            issue: 'An INTEGER answer is a whole number such as 12 (no sign or decimals).',
          };
    case 'NEGATIVE':
      return NEGATIVE.test(text)
        ? { ok: true, answer: { value: Number(text) } }
        : { ok: false, issue: 'A NEGATIVE answer is a whole number below zero such as -7.' };
    case 'DECIMAL':
      return DECIMAL.test(text)
        ? { ok: true, answer: { value: Number(text) } }
        : {
            ok: false,
            issue: 'A DECIMAL answer has digits after the point, such as 0.25 or -1.5.',
          };
    case 'FRACTION': {
      const match = FRACTION.exec(text);
      const numerator = Number(match?.[1]);
      const denominator = Number(match?.[2]);
      if (!match || denominator === 0) {
        return {
          ok: false,
          issue:
            'A FRACTION answer is written numerator/denominator, such as 1/2; the denominator cannot be 0.',
        };
      }
      return { ok: true, answer: { value: numerator / denominator, numerator, denominator } };
    }
  }
}

/** Marks: a positive number with at most two decimals, up to the configured maximum. */
export function parseMarks(
  text: string,
): { ok: true; marks: number } | { ok: false; issue: string } {
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(text)) {
    return {
      ok: false,
      issue: 'Marks must be a number with at most two decimals, such as 1 or 2.5.',
    };
  }
  const marks = Number(text);
  if (marks <= 0 || marks > IMPORT_LIMITS.maxMarks) {
    return {
      ok: false,
      issue: `Marks must be above 0 and at most ${String(IMPORT_LIMITS.maxMarks)}.`,
    };
  }
  return { ok: true, marks };
}

// --- image references ---------------------------------------------------------------------------

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp'] as const;
export const isImageName = (name: string) =>
  IMAGE_EXTENSIONS.some((extension) => name.toLowerCase().endsWith(`.${extension}`));

/** True when a ZIP entry or reference path could escape its folder or is not a plain relative path. */
export function isUnsafePath(path: string): boolean {
  return (
    path === '' ||
    path.includes('\0') ||
    path.includes('\\') ||
    path.startsWith('/') ||
    /^[a-zA-Z]:/.test(path) ||
    path.split('/').some((part) => part === '..')
  );
}

/** Lower-case, forward-slash key under which a ZIP entry or reference is compared. */
export const imageKey = (path: string) => path.trim().toLowerCase();

const PRIVATE_HOST = /^(localhost|.*\.(local|localhost|internal|lan|home|corp|test|invalid))$/i;

/**
 * Image URLs are only stored, never fetched. Accepted: https, no credentials, a public-looking
 * host name (no IP literals, no localhost or internal names).
 */
export function checkImageUrl(
  value: string,
): { ok: true; url: string } | { ok: false; issue: string } {
  if (value.length > IMPORT_LIMITS.maxImageReferenceLength) {
    return { ok: false, issue: 'The image URL is too long.' };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, issue: 'The image URL is not a valid URL.' };
  }
  if (url.protocol !== 'https:')
    return { ok: false, issue: 'Image URLs must start with https://.' };
  if (url.username !== '' || url.password !== '') {
    return { ok: false, issue: 'Image URLs cannot contain a user name or password.' };
  }
  const host = url.hostname;
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');
  if (isIp || PRIVATE_HOST.test(host) || !host.includes('.')) {
    return { ok: false, issue: 'The image URL must point to a public web address.' };
  }
  return { ok: true, url: url.toString() };
}

// --- duplicates ---------------------------------------------------------------------------------

/** Text compared for duplicates: case, accents-as-written, punctuation and spacing are ignored. */
export function normalizeQuestion(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface DuplicateCandidate {
  readonly normalized: string;
  readonly words: ReadonlySet<string>;
  readonly categoryId: string;
  readonly complexity: string;
  /** Shown to the author: "an existing question" or "row 7". */
  readonly label: string;
}

export function toCandidate(
  text: string,
  categoryId: string,
  complexity: string,
  label: string,
): DuplicateCandidate {
  const normalized = normalizeQuestion(text);
  return { normalized, words: new Set(normalized.split(' ')), categoryId, complexity, label };
}

/** Questions at least this alike (shared words / all words) and long enough are "similar". */
export const SIMILARITY_THRESHOLD = 0.9;
const MIN_WORDS_FOR_SIMILARITY = 4;

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

export type DuplicateVerdict =
  { readonly kind: 'NONE' } | { readonly kind: 'EXACT' | 'SIMILAR'; readonly reason: string };

/**
 * EXACT: same normalized text, category and complexity as another question.
 * SIMILAR: same category and the same text at another complexity, or wording at least 90%
 * alike. Only questions of the same category are compared.
 */
export function classifyDuplicate(
  subject: DuplicateCandidate,
  others: readonly DuplicateCandidate[],
): DuplicateVerdict {
  let similar: DuplicateVerdict = { kind: 'NONE' };
  for (const other of others) {
    if (other.categoryId !== subject.categoryId) continue;
    if (other.normalized === subject.normalized) {
      if (other.complexity === subject.complexity) {
        return {
          kind: 'EXACT',
          reason: `Same question text, category and complexity as ${other.label}.`,
        };
      }
      similar = {
        kind: 'SIMILAR',
        reason: `Same question text and category as ${other.label}, at complexity ${other.complexity}.`,
      };
      continue;
    }
    if (
      similar.kind === 'NONE' &&
      subject.words.size >= MIN_WORDS_FOR_SIMILARITY &&
      other.words.size >= MIN_WORDS_FOR_SIMILARITY &&
      jaccard(subject.words, other.words) >= SIMILARITY_THRESHOLD
    ) {
      similar = {
        kind: 'SIMILAR',
        reason: `The wording is almost the same as ${other.label}.`,
      };
    }
  }
  return similar;
}
