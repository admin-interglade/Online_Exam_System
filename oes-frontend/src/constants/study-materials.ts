import {
  type MaterialDifficulty,
  type MaterialStatus,
  type MaterialType,
  type VisibilityType,
} from '@/types/study-materials';

/** Study material vocabulary shared by the admin library and the student pages. */

/** Types an administrator can create. The legacy types only exist on older rows. */
export const CREATABLE_TYPES: readonly MaterialType[] = [
  'PDF',
  'WORKSHEET',
  'VIDEO',
  'VIDEO_LINK',
  'ARTICLE',
];
export const MATERIAL_TYPES: readonly MaterialType[] = [
  ...CREATABLE_TYPES,
  'DOCUMENT',
  'IMAGE',
  'LINK',
];
export const DIFFICULTIES: readonly MaterialDifficulty[] = ['EASY', 'MEDIUM', 'HARD'];
export const STATUSES: readonly MaterialStatus[] = ['DRAFT', 'PUBLISHED', 'ARCHIVED'];
export const VISIBILITY_TYPES: readonly VisibilityType[] = [
  'ALL_STUDENTS',
  'NON_QUALIFIED_STUDENTS',
  'SPECIFIC_CATEGORIES',
];

export const TYPE_LABEL: Readonly<Record<MaterialType, string>> = {
  PDF: 'PDF',
  WORKSHEET: 'Worksheet',
  VIDEO: 'Video (file)',
  VIDEO_LINK: 'Video link',
  ARTICLE: 'Article',
  DOCUMENT: 'Document',
  IMAGE: 'Image',
  LINK: 'Link',
};
export const DIFFICULTY_LABEL: Readonly<Record<MaterialDifficulty, string>> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
};
export const STATUS_LABEL: Readonly<Record<MaterialStatus, string>> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};
export const VISIBILITY_LABEL: Readonly<Record<VisibilityType, string>> = {
  ALL_STUDENTS: 'All students',
  NON_QUALIFIED_STUDENTS: 'Students not yet qualified for the level',
  SPECIFIC_CATEGORIES: 'Specific categories',
};

/** Limits the backend documents; `/options` may override them. */
export const DEFAULT_MATERIAL_LIMITS = {
  maxFileBytes: 25 * 1024 * 1024,
  maxVideoBytes: 100 * 1024 * 1024,
  maxContentLength: 100_000,
  maxCategories: 20,
} as const;

/** Allowed file extensions per material type (checked again by the backend by content). */
export const FILE_EXTENSIONS: Readonly<Partial<Record<MaterialType, readonly string[]>>> = {
  PDF: ['.pdf', '.docx', '.xlsx', '.pptx'],
  WORKSHEET: ['.pdf', '.docx', '.xlsx', '.pptx', '.png', '.jpg', '.jpeg'],
  VIDEO: ['.mp4', '.webm'],
};

/** Providers shown when `/options` does not list any. */
export const DEFAULT_VIDEO_PROVIDERS: readonly string[] = ['youtube.com', 'youtu.be', 'vimeo.com'];

/** Types a student opens through a short-lived signed URL. */
export const SIGNED_URL_TYPES: readonly MaterialType[] = [
  'PDF',
  'WORKSHEET',
  'VIDEO',
  'DOCUMENT',
  'IMAGE',
];
