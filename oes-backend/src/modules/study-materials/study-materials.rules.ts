import { createHmac } from 'node:crypto';

import sanitizeHtml from 'sanitize-html';

import type { ErrorDetail } from '../../common/errors/app-error.js';
import {
  type DetectedFileType,
  detectFileType,
  detectOfficeType,
  MIME_BY_TYPE,
} from '../../common/security/upload-policy.js';

/**
 * Rules of the study material library (docs/study-materials-api.md). Pure functions: no
 * database, no clock. The service loads the facts and asks these functions what they mean.
 */

export const MATERIAL_TYPES = ['PDF', 'VIDEO', 'VIDEO_LINK', 'ARTICLE', 'WORKSHEET'] as const;
export type MaterialType = (typeof MATERIAL_TYPES)[number];
/** Types stored before the library existed. They stay valid but are never created. */
export const LEGACY_TYPES = ['DOCUMENT', 'IMAGE', 'LINK'] as const;
export type StoredMaterialType = MaterialType | (typeof LEGACY_TYPES)[number];

export const MATERIAL_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type MaterialStatus = (typeof MATERIAL_STATUSES)[number];

export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const VISIBILITY_TYPES = [
  'ALL_STUDENTS',
  'NON_QUALIFIED_STUDENTS',
  'SPECIFIC_CATEGORIES',
] as const;
export type VisibilityType = (typeof VISIBILITY_TYPES)[number];

export const USAGE_ACTIONS = ['VIEW', 'DOWNLOAD', 'DOWNLOAD_DENIED'] as const;
export type UsageAction = (typeof USAGE_ACTIONS)[number];

export const MATERIAL_ACTIONS = [
  'EDIT',
  'PUBLISH',
  'UNPUBLISH',
  'ARCHIVE',
  'RESTORE',
  'REPLACE_FILE',
  'SET_VISIBILITY',
  'PREVIEW',
] as const;
export type MaterialAction = (typeof MATERIAL_ACTIONS)[number];

export const MATERIAL_LIMITS = {
  title: 200,
  description: 2_000,
  content: 100_000,
  name: 100,
  visibilityCategories: 20,
} as const;

export const TYPE_LABELS: Readonly<Record<MaterialType, string>> = {
  PDF: 'PDF or document',
  VIDEO: 'Video file',
  VIDEO_LINK: 'Video link',
  ARTICLE: 'Article',
  WORKSHEET: 'Worksheet',
};
export const DIFFICULTY_LABELS: Readonly<Record<Difficulty, string>> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
};
export const VISIBILITY_LABELS: Readonly<Record<VisibilityType, string>> = {
  ALL_STUDENTS: 'All students',
  NON_QUALIFIED_STUDENTS: 'Students who have not qualified for the level',
  SPECIFIC_CATEGORIES: 'Specific categories',
};
export const STATUS_LABELS: Readonly<Record<MaterialStatus, string>> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};

export const isLibraryType = (type: string): type is MaterialType =>
  (MATERIAL_TYPES as readonly string[]).includes(type);

/** Types whose source is an uploaded object. */
export const FILE_TYPES: ReadonlySet<string> = new Set(['PDF', 'WORKSHEET', 'VIDEO']);
export const isFileType = (type: string) => FILE_TYPES.has(type);

/** What each action needs. Readers see only PREVIEW. */
export function allowedActions(
  status: MaterialStatus,
  type: string,
  canManage: boolean,
): MaterialAction[] {
  if (!canManage) return ['PREVIEW'];
  const replace: MaterialAction[] = isFileType(type) ? ['REPLACE_FILE'] : [];
  switch (status) {
    case 'DRAFT':
      return ['EDIT', 'PUBLISH', 'ARCHIVE', ...replace, 'SET_VISIBILITY', 'PREVIEW'];
    case 'PUBLISHED':
      return ['EDIT', 'UNPUBLISH', 'ARCHIVE', ...replace, 'SET_VISIBILITY', 'PREVIEW'];
    case 'ARCHIVED':
      return ['RESTORE', 'PREVIEW'];
  }
}

/** Articles and video links have nothing to download; others follow the admin's switch. */
export const studentMayDownload = (type: string, downloadAllowed: boolean) =>
  isFileType(type) && downloadAllowed;

// --- classification ----------------------------------------------------------------------------

export interface TaxonomyLookup {
  readonly isActive: boolean;
  /** Topics only: the section the topic belongs to. */
  readonly sectionId?: string;
}

export interface ClassificationInput {
  readonly levelId: string | null;
  readonly level: TaxonomyLookup | null;
  readonly categoryId: string | null;
  readonly category: TaxonomyLookup | null;
  readonly sectionId: string | null;
  readonly section: TaxonomyLookup | null;
  readonly topicId: string | null;
  readonly topic: TaxonomyLookup | null;
}

export type ClassificationField = 'level' | 'category' | 'section' | 'topic';

/**
 * Checks that the chosen level, category, section and topic exist in the organization and that a
 * topic belongs to the chosen section. A value that is not in `activeCheck` may be inactive (it
 * was chosen earlier and is only being kept); one that is must be active.
 */
export function classificationIssues(
  input: ClassificationInput,
  activeCheck: ReadonlySet<ClassificationField>,
): ErrorDetail[] {
  const issues: ErrorDetail[] = [];
  const check = (
    field: ClassificationField,
    id: string | null,
    found: TaxonomyLookup | null,
    label: string,
  ) => {
    if (id === null) return;
    if (!found) issues.push({ field: `${field}Id`, issue: `Choose an existing ${label}.` });
    else if (!found.isActive && activeCheck.has(field)) {
      issues.push({ field: `${field}Id`, issue: `This ${label} is not active.` });
    }
  };
  check('level', input.levelId, input.level, 'level');
  check('category', input.categoryId, input.category, 'category');
  check('section', input.sectionId, input.section, 'section');
  check('topic', input.topicId, input.topic, 'topic');
  if (input.topicId !== null && input.sectionId === null) {
    issues.push({ field: 'sectionId', issue: 'Choose the section the topic belongs to.' });
  } else if (
    input.topicId !== null &&
    input.topic?.sectionId !== undefined &&
    input.topic.sectionId !== input.sectionId
  ) {
    issues.push({ field: 'topicId', issue: 'This topic does not belong to the chosen section.' });
  }
  return issues;
}

// --- visibility --------------------------------------------------------------------------------

export interface VisibilitySetting {
  readonly type: VisibilityType;
  readonly categoryIds: readonly string[];
}

/** Problems with a visibility setting. `unknownCategoryIds` are ids that are not active categories. */
export function visibilityIssues(
  setting: VisibilitySetting,
  levelId: string | null,
  unknownCategoryIds: readonly string[] = [],
): ErrorDetail[] {
  const issues: ErrorDetail[] = [];
  const unique = new Set(setting.categoryIds);
  if (setting.type === 'SPECIFIC_CATEGORIES') {
    if (unique.size === 0) {
      issues.push({ field: 'categoryIds', issue: 'Choose at least one category.' });
    } else if (unique.size > MATERIAL_LIMITS.visibilityCategories) {
      issues.push({
        field: 'categoryIds',
        issue: `Choose at most ${String(MATERIAL_LIMITS.visibilityCategories)} categories.`,
      });
    } else if (unique.size !== setting.categoryIds.length) {
      issues.push({ field: 'categoryIds', issue: 'A category is listed twice.' });
    } else if (unknownCategoryIds.length > 0) {
      issues.push({
        field: 'categoryIds',
        issue: 'Every category must be an active category of the organization.',
      });
    }
  } else if (setting.categoryIds.length > 0) {
    issues.push({
      field: 'categoryIds',
      issue: 'Categories can only be chosen for "Specific categories".',
    });
  }
  if (setting.type === 'NON_QUALIFIED_STUDENTS' && levelId === null) {
    issues.push({
      field: 'levelId',
      issue: 'Choose the level whose qualification decides who sees this material.',
    });
  }
  return issues;
}

export interface VisibilityMaterial {
  readonly schoolId: string | null;
  readonly levelId: string | null;
  readonly visibility: VisibilitySetting;
}

export interface StudentContext {
  readonly schoolId: string | null;
  readonly categoryId: string | null;
  /** Levels the student has a PUBLISHED, QUALIFIED result for. */
  readonly qualifiedLevelIds: ReadonlySet<string>;
}

/**
 * Whether a PUBLISHED material is visible to a student. `school_id` narrows every type;
 * `NON_QUALIFIED_STUDENTS` shows it to students who have not qualified for the material's level
 * (including those who never took it); `SPECIFIC_CATEGORIES` to students of the listed categories.
 * The classification columns (level, category) do not hide a material by themselves.
 */
export function isVisibleToStudent(material: VisibilityMaterial, student: StudentContext): boolean {
  if (material.schoolId !== null && material.schoolId !== student.schoolId) return false;
  switch (material.visibility.type) {
    case 'ALL_STUDENTS':
      return true;
    case 'SPECIFIC_CATEGORIES':
      return (
        student.categoryId !== null && material.visibility.categoryIds.includes(student.categoryId)
      );
    case 'NON_QUALIFIED_STUDENTS':
      // Without a target level the rule cannot be decided: hide rather than expose.
      return material.levelId !== null && !student.qualifiedLevelIds.has(material.levelId);
  }
}

// --- publishing --------------------------------------------------------------------------------

export interface PublishCandidate {
  readonly title: string;
  readonly type: string;
  readonly storageKey: string | null;
  readonly externalUrl: string | null;
  readonly content: string | null;
  readonly visibility: VisibilitySetting;
  readonly levelId: string | null;
  /** The classification problems (existence, activity, topic in section) found for all fields. */
  readonly classification: readonly ErrorDetail[];
  /** Level and category are required to publish. */
  readonly categoryId: string | null;
  /** Visibility category ids that are not active categories. */
  readonly unknownVisibilityCategoryIds: readonly string[];
}

export const hasSource = (candidate: {
  type: string;
  storageKey: string | null;
  externalUrl: string | null;
  content: string | null;
}) => {
  if (isFileType(candidate.type)) return candidate.storageKey !== null;
  if (candidate.type === 'VIDEO_LINK') return candidate.externalUrl !== null;
  if (candidate.type === 'ARTICLE') return (candidate.content ?? '').trim() !== '';
  return false;
};

const SOURCE_ISSUES: Readonly<Record<string, string>> = {
  PDF: 'Upload the file.',
  WORKSHEET: 'Upload the worksheet file.',
  VIDEO: 'Upload the video file.',
  VIDEO_LINK: 'Add the video link.',
  ARTICLE: 'Write the article content.',
};

/** Everything that must hold before a material is shown to students. Empty = publishable. */
export function publishIssues(candidate: PublishCandidate): ErrorDetail[] {
  const issues: ErrorDetail[] = [];
  if (candidate.title.trim() === '') issues.push({ field: 'title', issue: 'Enter a title.' });
  if (!isLibraryType(candidate.type)) {
    issues.push({ field: 'type', issue: 'Choose a material type.' });
  } else if (!hasSource(candidate)) {
    issues.push({
      field: 'source',
      issue: SOURCE_ISSUES[candidate.type] ?? 'Add the material.',
    });
  }
  if (candidate.levelId === null) issues.push({ field: 'levelId', issue: 'Choose a level.' });
  if (candidate.categoryId === null) {
    issues.push({ field: 'categoryId', issue: 'Choose a category.' });
  }
  issues.push(...candidate.classification);
  issues.push(
    ...visibilityIssues(
      candidate.visibility,
      candidate.levelId,
      candidate.unknownVisibilityCategoryIds,
    ),
  );
  return issues;
}

// --- files -------------------------------------------------------------------------------------

const EXTENSION_TYPES: Readonly<Record<string, DetectedFileType>> = {
  pdf: 'pdf',
  docx: 'docx',
  xlsx: 'xlsx',
  pptx: 'pptx',
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  mp4: 'mp4',
  webm: 'webm',
};

const DOCUMENT_FILES: readonly DetectedFileType[] = ['pdf', 'docx', 'xlsx', 'pptx'];
const ALLOWED_FILES: Readonly<Record<string, readonly DetectedFileType[]>> = {
  PDF: DOCUMENT_FILES,
  WORKSHEET: [...DOCUMENT_FILES, 'png', 'jpeg'],
  VIDEO: ['mp4', 'webm'],
};

export type UploadVerdict =
  | { readonly ok: true; readonly type: DetectedFileType; readonly contentType: string }
  /** `unsupported`: not an allowed kind of file at all (415). `rejected`: 422. */
  | { readonly ok: false; readonly kind: 'unsupported' | 'rejected'; readonly issue: string };

const normalizeMime = (value: string) => (value.split(';')[0] ?? '').trim().toLowerCase();

/**
 * Accepts an upload only when its magic bytes, extension and declared MIME type all agree and
 * the kind of file fits the material type.
 */
export function classifyUpload(
  materialType: string,
  file: { readonly name: string; readonly contentType: string; readonly bytes: Uint8Array },
): UploadVerdict {
  const allowed = ALLOWED_FILES[materialType];
  if (!allowed) {
    return { ok: false, kind: 'rejected', issue: 'This type of material does not take a file.' };
  }
  if (file.bytes.byteLength === 0) {
    return { ok: false, kind: 'rejected', issue: 'The file is empty.' };
  }
  const extension = file.name.includes('.') ? (file.name.split('.').pop() ?? '').toLowerCase() : '';
  const byExtension = EXTENSION_TYPES[extension];
  const head = file.bytes.subarray(0, 64);
  let detected = detectFileType(head);
  if (detected === 'zip') detected = detectOfficeType(file.bytes) ?? 'zip';
  if (
    !byExtension ||
    !detected ||
    detected === 'zip' ||
    detected === 'gif' ||
    detected === 'webp'
  ) {
    return {
      ok: false,
      kind: 'unsupported',
      issue: 'This kind of file is not allowed. Use PDF, DOCX, XLSX, PPTX, PNG, JPEG, MP4 or WebM.',
    };
  }
  if (detected !== byExtension || normalizeMime(file.contentType) !== MIME_BY_TYPE[detected]) {
    return {
      ok: false,
      kind: 'rejected',
      issue: 'The file content does not match its extension or type.',
    };
  }
  if (!allowed.includes(detected)) {
    return {
      ok: false,
      kind: 'rejected',
      issue: `A ${detected.toUpperCase()} file cannot be used for this type of material.`,
    };
  }
  return { ok: true, type: detected, contentType: MIME_BY_TYPE[detected] };
}

// --- video links -------------------------------------------------------------------------------

export type VideoUrlVerdict =
  | {
      readonly ok: true;
      readonly url: string;
      readonly provider: string;
      readonly reference: string | null;
    }
  | { readonly ok: false; readonly issue: string };

const hostMatches = (host: string, suffix: string) =>
  host === suffix || host.endsWith(`.${suffix}`);

function videoReference(host: string, url: URL): string | null {
  const parts = url.pathname.split('/').filter((part) => part !== '');
  if (hostMatches(host, 'youtu.be')) return parts[0] ?? null;
  if (hostMatches(host, 'youtube.com') || hostMatches(host, 'youtube-nocookie.com')) {
    if (url.pathname === '/watch') return url.searchParams.get('v');
    if (['embed', 'shorts', 'live', 'v'].includes(parts[0] ?? '')) return parts[1] ?? null;
    return null;
  }
  if (hostMatches(host, 'vimeo.com')) {
    return [...parts].reverse().find((part) => /^\d+$/.test(part)) ?? null;
  }
  return null;
}

/**
 * Accepts only https links, with no credentials, on a host that is one of the allowed provider
 * suffixes (`youtube.com` allows `www.youtube.com`, never `evilyoutube.com`).
 */
export function validateVideoUrl(raw: string, providers: readonly string[]): VideoUrlVerdict {
  const text = raw.trim();
  if (text === '' || text.length > 2_048) {
    return { ok: false, issue: 'Enter a video link of up to 2048 characters.' };
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, issue: 'Enter a valid video link.' };
  }
  if (url.protocol !== 'https:')
    return { ok: false, issue: 'The video link must start with https://.' };
  if (url.username !== '' || url.password !== '') {
    return { ok: false, issue: 'The video link must not contain a user name or password.' };
  }
  if (url.port !== '') return { ok: false, issue: 'The video link must not name a port.' };
  const host = url.hostname.toLowerCase();
  const suffix = providers.find((provider) => hostMatches(host, provider.toLowerCase()));
  if (!suffix) {
    return { ok: false, issue: 'Videos can only be linked from an allowed video provider.' };
  }
  const provider = hostMatches(host, 'youtu.be')
    ? 'youtube'
    : (suffix.split('.')[0] ?? suffix).toLowerCase();
  const reference = videoReference(host, url);
  return {
    ok: true,
    url: url.toString(),
    provider,
    reference: reference !== null && /^[\w-]{1,100}$/.test(reference) ? reference : null,
  };
}

// --- articles ----------------------------------------------------------------------------------

const ARTICLE_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'div',
  'span',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'blockquote',
  'code',
  'pre',
  'a',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'img',
];

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/**
 * Allowlist sanitizer for article content: headings, paragraphs, lists, emphasis, links
 * (`http(s)` and `mailto`, always `rel="noopener noreferrer"`), tables, and images from `https`
 * only. Scripts, styles, event handlers, iframes and everything else are removed.
 */
export function sanitizeArticleHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ARTICLE_TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['https'] },
    allowProtocolRelative: false,
    transformTags: {
      a: (_tag, attribs) => {
        const href = (attribs.href ?? '').trim();
        const kept: Record<string, string> = {};
        if (SAFE_LINK.test(href)) kept.href = href;
        if (attribs.title) kept.title = attribs.title;
        kept.rel = 'noopener noreferrer';
        return { tagName: 'a', attribs: kept };
      },
    },
    exclusiveFilter: (frame) =>
      frame.tag === 'img' && !/^https:\/\//i.test((frame.attribs.src ?? '').trim()),
  }).trim();
}

// --- misc --------------------------------------------------------------------------------------

/** Escapes `%`, `_` and `\` so a search term is matched literally by `ilike`. */
export const escapeLike = (term: string) => term.replace(/[\\%_]/g, (char) => `\\${char}`);

/** SHA-256 HMAC of a network address with a secret pepper. The raw address is never stored. */
export const hashIp = (ip: string, pepper: string) =>
  createHmac('sha256', pepper).update(ip).digest('hex');

export const truncateUserAgent = (value: string | undefined) =>
  value === undefined || value === '' ? null : value.slice(0, 200);
